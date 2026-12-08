import { Platform } from "react-native";
import * as Notifications from "expo-notifications";

// Reminders are scheduled on the phone itself (local notifications), so they
// still fire when the app is closed and do not need the server to be awake.

const CHANNEL_ID = "appointment-reminders";
const ID_PREFIX = "appt-";
// Minutes before the appointment time at which the phone sounds a reminder
const REMINDER_OFFSETS_MIN = [5, 1];

// Show the banner and play the sound even while the app is open
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

type ReminderAppointment = {
  _id: string;
  status: string;
  preferredDate: string;
  service?: { name?: string };
};

const setupChannel = async () => {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: "Appointment reminders",
    importance: Notifications.AndroidImportance.MAX,
    sound: "default",
    vibrationPattern: [0, 500, 250, 500],
    // play on the alarm volume so it is harder to miss
    audioAttributes: {
      usage: Notifications.AndroidAudioUsage.ALARM,
      contentType: Notifications.AndroidAudioContentType.SONIFICATION,
    },
  });
};

const ensurePermission = async () => {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
};

const cancelOurReminders = async () => {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.startsWith(ID_PREFIX))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
};

const doSync = async (appointments: ReminderAppointment[]) => {
  if (Platform.OS === "web") return;
  try {
    await setupChannel(); // must exist before Android asks for permission
    const allowed = await ensurePermission();

    // rebuild from scratch so cancelled/completed/rescheduled ones disappear
    await cancelOurReminders();
    if (!allowed) return;

    const now = Date.now();
    for (const a of appointments) {
      if (a.status !== "pending" && a.status !== "queued") continue;
      const start = new Date(a.preferredDate).getTime();
      if (Number.isNaN(start)) continue;

      const timeLabel = new Date(start).toLocaleTimeString(undefined, {
        hour: "numeric",
        minute: "2-digit",
      });

      for (const mins of REMINDER_OFFSETS_MIN) {
        const fireAt = start - mins * 60 * 1000;
        if (fireAt <= now) continue; // already past, skip

        await Notifications.scheduleNotificationAsync({
          identifier: `${ID_PREFIX}${a._id}-${mins}`,
          content: {
            title:
              mins === 1
                ? "Appointment in 1 minute"
                : `Appointment in ${mins} minutes`,
            body: `${a.service?.name ?? "Your request"} at ${timeLabel}. Please get ready.`,
            sound: "default",
            priority: Notifications.AndroidNotificationPriority.MAX,
            data: { appointmentId: a._id },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: new Date(fireAt),
            channelId: CHANNEL_ID,
            // exact delivery on Android (needs the exact-alarm permission)
            delivery: "alarmClock",
          },
        });
      }
    }
  } catch (err) {
    console.log("REMINDER SYNC ERROR:", err);
  }
};

// Runs one sync at a time, so two screens refreshing together can't cancel
// each other's freshly scheduled reminders.
let queue: Promise<void> = Promise.resolve();

export const syncAppointmentReminders = (
  appointments: ReminderAppointment[],
) => {
  queue = queue.then(() => doSync(appointments));
  return queue;
};

export const cancelAllReminders = async () => {
  if (Platform.OS === "web") return;
  queue = queue.then(async () => {
    try {
      await cancelOurReminders();
    } catch (err) {
      console.log("REMINDER CANCEL ERROR:", err);
    }
  });
  return queue;
};
