// Built-in sticker packs. To stay fully working with zero external API, stickers are rendered as
// large emoji glyphs (Discord-style standalone, no message bubble). A real image/Lottie pack can
// drop in later by giving a sticker an `img` URL instead of a `char`.

export const STICKER_PACKS = [
  {
    id: 'reactions',
    name: 'Reactions',
    stickers: [
      { id: 'thumbsup', char: '👍', name: 'Thumbs Up' },
      { id: 'heart', char: '❤️', name: 'Heart' },
      { id: 'laugh', char: '😂', name: 'Laughing' },
      { id: 'fire', char: '🔥', name: 'Fire' },
      { id: 'tada', char: '🎉', name: 'Party' },
      { id: 'clap', char: '👏', name: 'Clap' },
      { id: 'eyes', char: '👀', name: 'Eyes' },
      { id: 'cry', char: '😭', name: 'Crying' },
      { id: 'rocket', char: '🚀', name: 'Rocket' },
      { id: 'hundred', char: '💯', name: '100' },
      { id: 'pray', char: '🙏', name: 'Please' },
      { id: 'sparkles', char: '✨', name: 'Sparkles' },
    ],
  },
  {
    id: 'mood',
    name: 'Mood',
    stickers: [
      { id: 'cool', char: '😎', name: 'Cool' },
      { id: 'love', char: '🥰', name: 'In Love' },
      { id: 'think', char: '🤔', name: 'Thinking' },
      { id: 'wink', char: '😉', name: 'Wink' },
      { id: 'party-face', char: '🥳', name: 'Celebrate' },
      { id: 'sleepy', char: '😴', name: 'Sleepy' },
      { id: 'mindblown', char: '🤯', name: 'Mind Blown' },
      { id: 'sweat', char: '😅', name: 'Phew' },
      { id: 'shush', char: '🤫', name: 'Shush' },
      { id: 'salute', char: '🫡', name: 'Salute' },
      { id: 'melt', char: '🫠', name: 'Melting' },
      { id: 'pleading', char: '🥺', name: 'Pleading' },
    ],
  },
  {
    id: 'work',
    name: 'At Work',
    stickers: [
      { id: 'check', char: '✅', name: 'Done' },
      { id: 'ship', char: '🚢', name: 'Ship It' },
      { id: 'bug', char: '🐛', name: 'Bug' },
      { id: 'chart', char: '📈', name: 'Up & Right' },
      { id: 'coffee', char: '☕', name: 'Coffee' },
      { id: 'brain', char: '🧠', name: 'Big Brain' },
      { id: 'handshake', char: '🤝', name: 'Deal' },
      { id: 'target', char: '🎯', name: 'On Target' },
      { id: 'bulb', char: '💡', name: 'Idea' },
      { id: 'warning', char: '⚠️', name: 'Heads Up' },
      { id: 'calendar', char: '📅', name: 'Schedule' },
      { id: 'trophy', char: '🏆', name: 'Win' },
    ],
  },
  {
    id: 'animals',
    name: 'Critters',
    stickers: [
      { id: 'cat', char: '🐱', name: 'Cat' },
      { id: 'dog', char: '🐶', name: 'Dog' },
      { id: 'fox', char: '🦊', name: 'Fox' },
      { id: 'panda', char: '🐼', name: 'Panda' },
      { id: 'unicorn', char: '🦄', name: 'Unicorn' },
      { id: 'penguin', char: '🐧', name: 'Penguin' },
      { id: 'frog', char: '🐸', name: 'Frog' },
      { id: 'owl', char: '🦉', name: 'Owl' },
      { id: 'turtle', char: '🐢', name: 'Turtle' },
      { id: 'octopus', char: '🐙', name: 'Octopus' },
      { id: 'bee', char: '🐝', name: 'Bee' },
      { id: 'butterfly', char: '🦋', name: 'Butterfly' },
    ],
  },
];

export const ALL_STICKERS = STICKER_PACKS.flatMap((p) => p.stickers.map((s) => ({ ...s, pack: p.id })));
export function stickerById(id) { return ALL_STICKERS.find((s) => s.id === id) || null; }
