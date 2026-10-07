import React from 'react';

export default function StudentAvatar({ name, major, size = 'md' }) {
  const initials = (name) => name.split(' ').filter(Boolean).slice(0,2).map((part) => part[0]).join('').toUpperCase();
  const avatarClass = size === 'sm' ? 'advisor-avatar small' : size === 'md' ? 'student-avatar' : 'mini-avatar';

  return <span className={`${avatarClass} avatar-${major?.toLowerCase()}`}>{initials(name)}</span>;
}
