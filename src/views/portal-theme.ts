export const PORTAL_THEME_COLOR = '#20211f';

// Palette shared by the portal layout and standalone customer tools.
export const PORTAL_THEME_CSS = `
@media screen{
  html.portal-theme{
    color-scheme:dark;--bg:${PORTAL_THEME_COLOR};--surface:var(--bg);--control:var(--bg);
    --accent:#ff5a1f;--on-accent:#0f0f0d;
    --ink:#faf8f3;--muted:#c4c3bb;--line:#494a45;--line-strong:#777872;
    --primary-hover:#deded7;--hover:#30312d;--active:#ff996d;
    --ok:#a5ddb0;--ok-bg:#243c2b;--warn:#ffd28a;--warn-bg:#403522;--err:#ffb5a9;--err-bg:#472d29;
    background:var(--bg);accent-color:var(--accent)
  }
}
@media print{html.portal-theme{color-scheme:light}}
`;
