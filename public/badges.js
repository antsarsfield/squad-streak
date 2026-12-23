// Badges, shared by the app and the server. Workout badges are earned once. Streak badges show how many
// times you've done it. Monthly and challenge badges can be earned again (the count goes up).
// n: what's written on the badge. t: its name. d: how you get it. c: which group it sits in on a profile.
export const BADGES = {
  s7: { c: "s", n: "7", e: "🔥", t: "On fire", d: "7-day streak", streak: 7 },
  s14: { c: "s", n: "14", e: "🔥", t: "Locked in", d: "2-week streak", streak: 14 },
  s30: { c: "s", n: "30", e: "🔥", t: "Iron month", d: "30-day streak", streak: 30 },
  s50: { c: "s", n: "50", e: "🔥", t: "Half century", d: "50-day streak", streak: 50 },
  s100: { c: "s", n: "100", e: "💯", t: "Centurion", d: "100-day streak", streak: 100 },
  s365: { c: "s", n: "365", e: "👑", t: "Year of iron", d: "365-day streak", streak: 365 },
  w25: { c: "g", n: "25", e: "💪", t: "Warmed up", d: "25 sessions", total: 25 },
  w50: { c: "g", n: "50", e: "💪", t: "Regular", d: "50 sessions", total: 50 },
  w100: { c: "g", n: "100", e: "🏋️", t: "Gym rat", d: "100 sessions", total: 100 },
  w250: { c: "g", n: "250", e: "🦾", t: "The machine", d: "250 sessions", total: 250 },
  first: { c: "f", n: "1st", e: "📸", t: "Say cheese", d: "First snap" },
  month: { c: "f", n: "MVP", e: "🏆", t: "Top of the month", d: "Most training days in a month" },
  challenge: { c: "f", n: "WIN", e: "🥇", t: "Challenge winner", d: "Won or completed a challenge" },
};
export const BADGE_GROUPS = [["s", "Streaks"], ["g", "Sessions"], ["f", "Firsts and wins"]];
export const REACTIONS = ["🔥", "💪", "👏", "😂", "🫡"];
