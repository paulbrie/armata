import Script from "next/script";

/** #922: the site's Google Tag Manager container. */
export const GTM_ID = "GTM-W5R3BCRQ";

/**
 * Google Tag Manager, as its install snippet gives it: the dataLayer with its `gtag` helper, then gtm.js, both once
 * the page is interactive. The root layout renders it in production builds only (the box's dev server and the tests
 * send nothing); what the container then loads and sets is configured in Tag Manager, not here.
 */
export function Analytics() {
  return (
    <>
      <Script id="gtm-datalayer" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());`}
      </Script>
      <Script src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`} strategy="afterInteractive" />
    </>
  );
}
