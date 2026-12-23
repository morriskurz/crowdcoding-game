// Player names are drawn on the 24/7 stream, so a human player never picks free text: the client
// offers a generated "Adjective Animal" name and the server only accepts names from this vocabulary
// (anything else becomes the generated name for that connection). Twitch-linked names can come later.

export const NAME_ADJECTIVES = [
  "Brave", "Swift", "Lucky", "Sneaky", "Mighty", "Jolly", "Clever", "Fuzzy",
  "Bold", "Calm", "Wild", "Zippy", "Sunny", "Cosmic", "Turbo", "Tiny",
  "Grumpy", "Happy", "Shiny", "Rapid", "Quiet", "Spicy", "Frosty", "Golden",
  "Pixel", "Bouncy", "Nimble", "Witty", "Dizzy", "Rusty", "Silent", "Noble",
] as const;

export const NAME_ANIMALS = [
  "Otter", "Fox", "Panda", "Gecko", "Badger", "Falcon", "Koala", "Llama",
  "Moose", "Newt", "Owl", "Puffin", "Quokka", "Raven", "Seal", "Tiger",
  "Wombat", "Yak", "Zebra", "Bison", "Crab", "Duck", "Ferret", "Goat",
  "Hedgehog", "Ibex", "Lemur", "Mole", "Narwhal", "Penguin", "Shark", "Toad",
] as const;

const ADJ = new Set<string>(NAME_ADJECTIVES);
const ANI = new Set<string>(NAME_ANIMALS);

/** Whether `name` is exactly one generated name ("Brave Otter"). */
export function isPlayerName(name: unknown): name is string {
  if (typeof name !== "string" || name.length > 16) return false;
  const parts = name.split(" ");
  return parts.length === 2 && ADJ.has(parts[0]) && ANI.has(parts[1]);
}

/** A generated name from any seed string (same seed, same name), e.g. the connection id. */
export function playerNameFor(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  h >>>= 0;
  return `${NAME_ADJECTIVES[h % NAME_ADJECTIVES.length]} ${NAME_ANIMALS[(h >>> 8) % NAME_ANIMALS.length]}`;
}

/** A random generated name (client side, for a new browser). */
export function randomPlayerName(rand: () => number = Math.random): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length) % xs.length];
  return `${pick(NAME_ADJECTIVES)} ${pick(NAME_ANIMALS)}`;
}

/** What the server shows for a joining human: their generated name if valid, else one derived from the connection id. */
export function safePlayerName(raw: unknown, connId: string): string {
  return isPlayerName(raw) ? raw : playerNameFor(connId);
}
