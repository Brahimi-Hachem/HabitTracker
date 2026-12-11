import { isDoneCheckIn, type CheckLike, type HabitLike } from '../../src/domain/streaks';

/** Test helper: same as the streak rule for a single row. */
export const isDone = (h: HabitLike, c: CheckLike | undefined) => isDoneCheckIn(h, c);
