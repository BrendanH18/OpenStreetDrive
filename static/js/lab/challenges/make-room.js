// Make room: a car merges into the gap ahead (shared/following.js, shared with Brakes ahead).

export const challenge = {
  id: "make-room",
  title: "Make room",
  map: "kitsilano",
  weather: "dry",
  time: "afternoon",
  seed: 47042,
  icon: "↘",
  difficulty: "Anticipation",
  hazard: "following",
  followingDistance: true,
  street: "West 4th Avenue",
  description:
    "A moving car changes lanes into the space ahead of you on West 4th Avenue, shortening your following gap.",
  lesson:
    "Ease off as soon as the car moves in. If coasting leaves too little room, brake gently until you have a usable gap again.",
};

export { followingScenario as scenario, install, stepFollowing as step } from "./shared/following.js";
