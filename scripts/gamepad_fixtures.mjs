// Standard gamepads and buttons for the input tests.
export const button = (value = 0, pressed = value >= 0.5) => ({ value, pressed });
export function pad({
  axes = [0, 0, 0, 0],
  buttons = {},
  count = 17,
  id = "Pad (STANDARD GAMEPAD)",
  index = 0,
  mapping = "standard",
  extra = {},
} = {}) {
  return {
    id,
    index,
    mapping,
    connected: true,
    axes,
    buttons: Array.from({ length: count }, (_, i) => buttons[i] ?? button()),
    ...extra,
  };
}
