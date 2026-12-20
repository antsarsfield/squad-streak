// Badges, shared by the app and the server. Streak and workout badges are earned once;
// monthly and challenge badges can be earned again (the count goes up).
export const BADGES = {
  first: { e: "📸", t: "First post", d: "Posted a first workout" },
  s7: { e: "🔥", t: "7-day streak", d: "Kept a streak going for a week", streak: 7 },
  s30: { e: "🔥", t: "30-day streak", d: "A month without breaking the streak", streak: 30 },
  s100: { e: "💯", t: "100-day streak", d: "100 days in a row", streak: 100 },
  s365: { e: "👑", t: "365-day streak", d: "A whole year", streak: 365 },
  w25: { e: "💪", t: "25 workouts", d: "25 training days", total: 25 },
  w100: { e: "🏋️", t: "100 workouts", d: "100 training days", total: 100 },
  month: { e: "🏆", t: "Top of the month", d: "Trained the most days in a month" },
  challenge: { e: "🥇", t: "Challenge winner", d: "Won or completed a challenge" },
};
export const REACTIONS = ["🔥", "💪", "👏", "😂", "🫡"];
