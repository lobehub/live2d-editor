/** Whether a failure message from LobeHub means the account ran out of credits (or has no plan that allows the call). */
export const isInsufficientCredits = (message: string | null | undefined): boolean =>
  !!message && /insufficient|not enough|out of credits|check your credits|credits?\b.*(exhaust|low|required)|balance|quota|payment required|\b402\b|余额|额度|不足/i.test(message);

/** The LobeHub page where an account tops up its credits: the personal one, or the workspace's when one is open. */
export const creditsUrl = (lobehubUrl: string, slug: string | null): string => {
  const base = lobehubUrl.replace(/\/+$/, '');
  return `${base}${slug ? `/${encodeURIComponent(slug)}` : ''}/settings/credits`;
};
