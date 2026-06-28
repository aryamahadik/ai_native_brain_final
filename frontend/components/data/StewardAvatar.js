'use client';

import Avatar, { avatarIdForSeed } from '@/lib/avatars';

export default function StewardAvatar({ name, size = 24 }) {
  const id = avatarIdForSeed(name || 'steward');
  return (
    <Avatar
      id={id}
      seed={name}
      size={size}
      rounded
      style={{ borderRadius: '50%', flex: 'none' }}
    />
  );
}
