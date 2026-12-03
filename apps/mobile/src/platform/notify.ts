/**
 * Local notifications (no push service): the background task asks the relay itself and, when something arrived,
 * shows a notification on this phone. While the app is open, it shows new messages itself and no notification.
 */
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";

const CHANNEL = "humanity";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});

export type NotifyPermission = "granted" | "denied" | "undetermined";

export async function notifyPermission(): Promise<NotifyPermission> {
  try {
    const p = await Notifications.getPermissionsAsync();
    return p.granted ? "granted" : p.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "denied";
  }
}

/** Asks once; the system remembers the answer. */
export async function askForNotifications(): Promise<boolean> {
  try {
    if (Platform.OS === "android") await Notifications.setNotificationChannelAsync(CHANNEL, { name: "HUMANITY", importance: Notifications.AndroidImportance.DEFAULT });
    const p = await Notifications.requestPermissionsAsync();
    return p.granted;
  } catch {
    return false;
  }
}

/** Shows one notification now. `data.chat` opens that chat when tapped. Does nothing without permission. */
export async function notify(title: string, body: string, data: Record<string, string>): Promise<void> {
  if ((await notifyPermission()) !== "granted") return;
  if (Platform.OS === "android") await Notifications.setNotificationChannelAsync(CHANNEL, { name: "HUMANITY", importance: Notifications.AndroidImportance.DEFAULT });
  await Notifications.scheduleNotificationAsync({ content: { title, body, data, ...(Platform.OS === "android" ? { channelId: CHANNEL } : {}) } as Notifications.NotificationContentInput, trigger: null });
}

/** Calls back with the data of a notification the person tapped (also the one that opened the app). */
export function onNotificationTapped(f: (data: Record<string, unknown>) => void): () => void {
  const last = Notifications.getLastNotificationResponse();
  if (last) f(last.notification.request.content.data ?? {});
  const sub = Notifications.addNotificationResponseReceivedListener((r) => f(r.notification.request.content.data ?? {}));
  return () => sub.remove();
}
