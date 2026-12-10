export const HABIT_COLORS = ['#2f7d6d', '#3b7ea1', '#5b6abf', '#8e5ea2', '#d9695f', '#c98a1b', '#6f8f3a', '#5f6b7a'];

export const HABIT_ICONS = ['check', 'book', 'drop', 'run', 'heart', 'moon', 'leaf', 'star'] as const;
export type HabitIconKey = (typeof HABIT_ICONS)[number];

export const WEEKDAYS: { value: number; label: string }[] = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];
