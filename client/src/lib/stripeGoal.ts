/** Home progress copy; the Gold Frame costs 100 Stripes, bandana avatars 125.
 *  Crew creation/joining is free and no longer a Stripes goal. */
export function getStripeGoal(stripes: number): { label: string; progress: number } {
  if (stripes < 100) {
    return { label: `${100 - stripes}◆ away from a Gold Frame`, progress: stripes / 100 };
  }
  if (stripes < 125) {
    return { label: `${125 - stripes}◆ away from a bandana avatar`, progress: (stripes - 100) / 25 };
  }
  return { label: 'Ready to shop the yard', progress: 1 };
}
