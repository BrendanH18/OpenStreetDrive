// Run named checks in order and count and print each success.
export let checks = 0;

export function passed(name) {
  checks++;
  if (name) console.log(`✓ ${name}`);
}

export function test(name, run) {
  run();
  passed(name);
}

export async function testAsync(name, run) {
  await run();
  passed(name);
}
