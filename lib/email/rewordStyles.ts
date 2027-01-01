/** The choices under "Reword with AI". Apart from rewordEmail.ts so the prompts stay out of the browser. */
export const REWORD_STYLES = { friendlier: "Friendlier", shorter: "Shorter", firmer: "Firmer" } as const;
export type RewordStyle = keyof typeof REWORD_STYLES;
