export function challengeConfig(challenge) {
  return {
    version: challenge.version || 1,
    challenge: challenge.id,
    map: challenge.map,
    seed: challenge.seed,
    weather: challenge.weather,
    time: challenge.time,
    traffic: 0,
    car: "compact",
    clock: 0,
  };
}

// Whether an authored time of day is after dark: "night" itself, or a clock time from 21:00 to 06:00.
export const isNight = (time) =>
  time === "night" || (/^\d/.test(time ?? "") && (parseInt(time, 10) < 6 || parseInt(time, 10) >= 21));
