const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

export function formatDate(value: string) {
  const parts = value.split("-");
  return dateFormat.format(
    new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])),
  );
}
