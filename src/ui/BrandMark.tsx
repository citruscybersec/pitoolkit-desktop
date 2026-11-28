/**
 * The PIToolkit mark: the "PI" monogram on a rounded tile, as on the app's
 * icon. Decorative: it always sits beside the name in words.
 */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="14" fill="var(--primary)" />
      <path
        fill="var(--primary-foreground)"
        transform="translate(32 32) scale(0.66) translate(-32 -32)"
        d="M7.0 8.0H27.0C36.2 8.0 43.9 13.4 46.0 21.0V11.0Q46.0 8.0 49.0 8.0H57.0Q60.0 8.0 60.0 11.0V53.0Q60.0 56.0 57.0 56.0H49.0Q46.0 56.0 46.0 53.0V32.0C43.9 39.6 36.2 45.0 27.0 45.0H24.0Q21.0 45.0 21.0 42.0V35.0Q21.0 32.0 24.0 32.0H27.0C30.9 32.0 34.0 29.5 34.0 26.5S30.9 21.0 27.0 21.0H17.0V53.0Q17.0 56.0 14.0 56.0H7.0Q4.0 56.0 4.0 53.0V11.0Q4.0 8.0 7.0 8.0Z"
      />
    </svg>
  );
}
