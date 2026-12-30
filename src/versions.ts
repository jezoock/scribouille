/** Whether a version is later than another one. Both are three numbers: `1.10.2`. */
export const isNewer = (version: string, than: string) => {
  const [one, other] = [version, than].map(text => text.split('.').map(Number));
  const place = one.findIndex((number, index) => number !== other[index]);
  return one[place] > other[place];
};
