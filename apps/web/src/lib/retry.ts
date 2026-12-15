// WHEN A FAILED READ IS ASKED AGAIN
// status is the API's answer, or null when no answer came (network trouble).
// Network or server trouble is asked again twice. A 429 means the API's shared limit of 5 requests a second was reached for a
// moment, so it is asked again three times; TanStack Query waits 1, 2, then 4 seconds in between, while the limit refills.
// Any other 4xx answer, such as not found or forbidden, will not change by asking again.
// Example: Dan opens an event while many visitors use the demo. GET /me/memberships answers 429, the page asks again a
// second later and shows normally, instead of loading forever.
export const shouldRetryRead = (failures: number, status: number | null): boolean => {
  if (status === 429) return failures < 3;
  return failures < 2 && (status === null || status >= 500);
};
