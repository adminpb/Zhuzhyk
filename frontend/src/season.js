// The winter holidays: from December 1 to January 14 Жужик decorates his little house (a Santa hat,
// a fir sprig with baubles over the calendar, a garland on the window). Same dates as backend/app/season.py.
export function festive(d = new Date()) {
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 14);
}
