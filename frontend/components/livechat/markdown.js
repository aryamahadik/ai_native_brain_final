import React from 'react';

const h = React.createElement;

/* Roster as a longest-name-first list, for resolving a plain "@Name" in message text.
   Memoised on the userMap IDENTITY: the map is stable across a render pass, so a thread of 200
   messages sorts once instead of once per message. */
let _mpMap = null;
let _mpList = [];
function mentionPeople(userMap) {
  if (!userMap || typeof userMap !== 'object') return [];
  if (userMap === _mpMap) return _mpList;
  _mpMap = userMap;
  _mpList = Object.values(userMap)
    .filter((u) => u && u.id && u.name)
    .sort((a, b) => b.name.length - a.name.length);
  return _mpList;
}

// ---------------------------------------------------------------------------
// Discord-flavored markdown renderer.
// Returns an array of React nodes (block-level). All text is rendered as React
// string children, so React auto-escapes — no HTML injection is possible and we
// never use dangerouslySetInnerHTML.
// ---------------------------------------------------------------------------

// Spoiler: click (or focus) to reveal. Stateful subcomponent.
function Spoiler({ children }) {
  const [revealed, setRevealed] = React.useState(false);
  return h(
    'span',
    {
      className: 'lc-spoiler' + (revealed ? ' lc-spoiler--shown' : ''),
      tabIndex: 0,
      role: 'button',
      'aria-label': revealed ? undefined : 'Spoiler, click to reveal',
      onClick: () => setRevealed(true),
      onKeyDown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setRevealed(true);
        }
      },
    },
    children
  );
}

// A monotonic key generator so every dynamically-created element gets a key.
function makeKeyer(prefix) {
  let n = 0;
  return () => `${prefix}-${n++}`;
}

const URL_RE = /https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;

// ---------------------------------------------------------------------------
// INLINE tokenizer
// Recursively parses inline syntax inside a string. Returns an array of React
// nodes (strings and elements). `opts` carries userMap / emojiByName /
// onMentionClick. `key()` mints unique keys.
// Precedence (checked left-to-right at each position):
//   `code`  ||spoiler||  **bold**  __underline__  ~~strike~~
//   *italic*  _italic_  <@mention>  @everyone/@here  :emoji:  url
// ---------------------------------------------------------------------------
function parseInline(text, opts, key) {
  const nodes = [];
  let buf = '';

  const flush = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  // Try to match a delimited span (open === close, e.g. ** or || or ~~ or `).
  // Returns the inner text + the index just past the closing delimiter, or null.
  const matchWrap = (str, i, delim) => {
    if (!str.startsWith(delim, i)) return null;
    const start = i + delim.length;
    const end = str.indexOf(delim, start);
    if (end === -1) return null;
    if (end === start) return null; // empty
    return { inner: str.slice(start, end), next: end + delim.length };
  };

  // Single-char italic with distinct rules so we don't eat ** or __.
  const matchItalic = (str, i, ch) => {
    if (str[i] !== ch) return null;
    // not a doubled delimiter (handled by bold/underline already)
    if (str[i + 1] === ch) return null;
    let j = i + 1;
    while (j < str.length) {
      if (str[j] === ch && str[j - 1] !== '\\') {
        if (j === i + 1) return null; // empty
        return { inner: str.slice(i + 1, j), next: j + 1 };
      }
      j++;
    }
    return null;
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i];

    // inline code — no further inline parsing inside
    if (c === '`') {
      const m = matchWrap(text, i, '`');
      if (m) {
        flush();
        nodes.push(h('code', { key: key(), className: 'lc-code' }, m.inner));
        i = m.next;
        continue;
      }
    }

    // spoiler ||text||
    if (c === '|' && text[i + 1] === '|') {
      const m = matchWrap(text, i, '||');
      if (m) {
        flush();
        nodes.push(
          h(Spoiler, { key: key() }, parseInline(m.inner, opts, key))
        );
        i = m.next;
        continue;
      }
    }

    // bold **text**
    if (c === '*' && text[i + 1] === '*') {
      const m = matchWrap(text, i, '**');
      if (m) {
        flush();
        nodes.push(
          h('strong', { key: key() }, parseInline(m.inner, opts, key))
        );
        i = m.next;
        continue;
      }
    }

    // underline __text__
    if (c === '_' && text[i + 1] === '_') {
      const m = matchWrap(text, i, '__');
      if (m) {
        flush();
        nodes.push(
          h(
            'span',
            { key: key(), className: 'lc-underline' },
            parseInline(m.inner, opts, key)
          )
        );
        i = m.next;
        continue;
      }
    }

    // strikethrough ~~text~~
    if (c === '~' && text[i + 1] === '~') {
      const m = matchWrap(text, i, '~~');
      if (m) {
        flush();
        nodes.push(h('del', { key: key() }, parseInline(m.inner, opts, key)));
        i = m.next;
        continue;
      }
    }

    // italic *text* or _text_
    if (c === '*' || c === '_') {
      const m = matchItalic(text, i, c);
      if (m) {
        flush();
        nodes.push(h('em', { key: key() }, parseInline(m.inner, opts, key)));
        i = m.next;
        continue;
      }
    }

    // mention <@userId>
    if (c === '<' && text[i + 1] === '@') {
      const close = text.indexOf('>', i + 2);
      if (close !== -1) {
        const raw = text.slice(i + 2, close);
        const userId = raw.replace(/^[!&]/, ''); // tolerate <@!id>/<@&id>
        if (userId && /^[A-Za-z0-9_-]+$/.test(userId)) {
          flush();
          const um = (opts.userMap && opts.userMap[userId]) || null;
          const name = um && um.name ? um.name : 'unknown';
          const props = { key: key(), className: 'lc-mention' };
          if (typeof opts.onMentionClick === 'function') {
            props.role = 'button';
            props.tabIndex = 0;
            props.onClick = () => opts.onMentionClick(userId);
            props.onKeyDown = (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                opts.onMentionClick(userId);
              }
            };
          }
          // Render the person's AVATAR inline before their name. A mention is a reference to a
          // HUMAN; "@Jordan" makes you read and match a name, while their face is recognised at a
          // glance — and it disambiguates two people with the same first name instantly.
          // `opts.renderAvatar` is injected by MessageItem (this module stays presentation-only and
          // has no avatar dependency of its own); without it the mention degrades to plain text.
          const avatarNode = typeof opts.renderAvatar === 'function'
            ? opts.renderAvatar(userId, um, key())
            : null;
          nodes.push(h('span', props, avatarNode, '@' + name));
          i = close + 1;
          continue;
        }
      }
    }

    // @everyone / @here
    if (c === '@') {
      const rest = text.slice(i);
      const mm = rest.match(/^@(everyone|here)\b/);
      if (mm) {
        flush();
        nodes.push(
          h('span', { key: key(), className: 'lc-mention' }, '@' + mm[1])
        );
        i += mm[0].length;
        continue;
      }

      // @Name — the shape the composer ACTUALLY sends.
      //
      // The `<@id>` branch above is the tidy token form, but nothing produces it: the composer
      // writes the plain name into the message body and carries the ids alongside in `mentions`.
      // So the avatar path was unreachable for every real message. This resolves the name against
      // the roster the same way Pages does (components/pages/mentionRender.js) — LONGEST name
      // first, so "Ana Marie" wins over "Ana", and only when the match ends on a word boundary so
      // "@Anabel" never matches "Ana".
      const people = mentionPeople(opts.userMap);
      if (people.length) {
        const after = rest.slice(1);
        const hit = people.find((u) => {
          if (!after.startsWith(u.name)) return false;
          const nxt = after[u.name.length];
          return nxt === undefined || /[\s.,!?;:)'"]/.test(nxt);
        });
        if (hit) {
          flush();
          const props = { key: key(), className: 'lc-mention' };
          if (typeof opts.onMentionClick === 'function') {
            props.role = 'button';
            props.tabIndex = 0;
            props.onClick = () => opts.onMentionClick(hit.id);
            props.onKeyDown = (e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); opts.onMentionClick(hit.id); }
            };
          }
          const av = typeof opts.renderAvatar === 'function' ? opts.renderAvatar(hit.id, hit, key()) : null;
          nodes.push(h('span', props, av, '@' + hit.name));
          i += 1 + hit.name.length;
          continue;
        }
      }
    }

    // emoji shortcode :name:
    if (c === ':') {
      const mm = text.slice(i).match(/^:([a-z0-9_+-]+):/i);
      if (mm) {
        const ch =
          typeof opts.emojiByName === 'function'
            ? opts.emojiByName(mm[1])
            : null;
        if (ch) {
          flush();
          nodes.push(h('span', { key: key(), className: 'lc-emoji' }, ch));
          i += mm[0].length;
          continue;
        }
        // not found → leave literal text (fall through)
      }
    }

    // auto-link URL
    if (c === 'h' && (text.startsWith('http://', i) || text.startsWith('https://', i))) {
      URL_RE.lastIndex = i;
      const mm = URL_RE.exec(text);
      if (mm && mm.index === i) {
        flush();
        const url = mm[0];
        nodes.push(
          h(
            'a',
            {
              key: key(),
              className: 'lc-link',
              href: url,
              target: '_blank',
              rel: 'noopener noreferrer',
            },
            url
          )
        );
        i += url.length;
        continue;
      }
    }

    // default — accumulate raw char (React will escape it)
    buf += c;
    i++;
  }

  flush();
  return nodes;
}

// Render the inner text of one block, turning single newlines into <br>.
function renderInlineWithBreaks(text, opts, key) {
  const lines = text.split('\n');
  const out = [];
  lines.forEach((line, idx) => {
    if (idx > 0) out.push(h('br', { key: key() }));
    const parsed = parseInline(line, opts, key);
    parsed.forEach((n) => out.push(n));
  });
  return out;
}

// ---------------------------------------------------------------------------
// BLOCK parsing.
// We split the source into segments by extracting fenced code blocks FIRST
// (so backticks inside them aren't treated as inline code), then line-parse the
// non-code segments for quotes / headings / lists / paragraphs.
// ---------------------------------------------------------------------------

const FENCE_RE = /```([^\n`]*)\n?([\s\S]*?)```/g;

function renderMarkdown(text, opts = {}) {
  const key = makeKeyer('md');
  const blocks = [];

  if (text == null) return blocks;
  const src = String(text);

  // Pass 1: split out fenced code blocks.
  let lastIndex = 0;
  let m;
  FENCE_RE.lastIndex = 0;
  const segments = []; // { type: 'text'|'code', value, lang? }
  while ((m = FENCE_RE.exec(src)) !== null) {
    if (m.index > lastIndex) {
      segments.push({ type: 'text', value: src.slice(lastIndex, m.index) });
    }
    const lang = (m[1] || '').trim();
    let body = m[2] || '';
    // strip one trailing newline that commonly precedes the closing fence
    body = body.replace(/\n$/, '');
    segments.push({ type: 'code', value: body, lang });
    lastIndex = FENCE_RE.lastIndex;
  }
  if (lastIndex < src.length) {
    segments.push({ type: 'text', value: src.slice(lastIndex) });
  }

  segments.forEach((seg) => {
    if (seg.type === 'code') {
      blocks.push(
        h(
          'pre',
          { key: key(), className: 'lc-codeblock' },
          h(
            'code',
            seg.lang ? { 'data-lang': seg.lang } : {},
            seg.value
          )
        )
      );
      return;
    }
    // text segment → line-based block parsing
    parseTextSegment(seg.value, opts, key, blocks);
  });

  return blocks;
}

function parseTextSegment(segText, opts, key, blocks) {
  const lines = segText.split('\n');
  let i = 0;
  // paragraph accumulator
  let para = [];

  const flushPara = () => {
    if (para.length === 0) return;
    const joined = para.join('\n');
    if (joined.trim() === '') {
      para = [];
      return;
    }
    blocks.push(
      h(
        'p',
        { key: key(), className: 'lc-p' },
        renderInlineWithBreaks(joined, opts, key)
      )
    );
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // heading
    const hm = line.match(/^(#{1,3})\s+(.*)$/);
    if (hm) {
      flushPara();
      const level = hm[1].length;
      const cls = level === 1 ? 'lc-h1' : level === 2 ? 'lc-h2' : 'lc-h3';
      blocks.push(
        h(
          'div',
          { key: key(), className: cls },
          parseInline(hm[2], opts, key)
        )
      );
      i++;
      continue;
    }

    // block quote (consecutive "> " lines)
    if (/^>\s?/.test(line)) {
      flushPara();
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        h(
          'blockquote',
          { key: key(), className: 'lc-quote' },
          renderInlineWithBreaks(qLines.join('\n'), opts, key)
        )
      );
      continue;
    }

    // unordered list (consecutive "- " or "* " lines)
    if (/^\s*[-*]\s+/.test(line)) {
      flushPara();
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*]\s+/, '');
        items.push(
          h('li', { key: key() }, parseInline(itemText, opts, key))
        );
        i++;
      }
      blocks.push(h('ul', { key: key(), className: 'lc-ul' }, items));
      continue;
    }

    // blank line → paragraph break
    if (line.trim() === '') {
      flushPara();
      i++;
      continue;
    }

    // ordinary paragraph line
    para.push(line);
    i++;
  }

  flushPara();
}

export default renderMarkdown;
