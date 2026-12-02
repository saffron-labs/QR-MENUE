export const formatINR = (paise: number): string => {
  const rupees = Math.abs(paise) / 100;
  return `${paise < 0 ? "−" : ""}₹${Number.isInteger(rupees) ? rupees : rupees.toFixed(2)}`;
};
