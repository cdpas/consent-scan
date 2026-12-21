import Script from "next/script";
import ReactGA from "react-ga4";
export default function Page() {
  return (
    <div>
      {/* <iframe src="https://www.youtube.com/embed/old"></iframe> */}
      <Script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABCD" strategy="afterInteractive" />
      <iframe src="https://www.google.com/maps/embed?pb=1" width={600} height={450} loading="lazy"></iframe>
    </div>
  );
}
ReactGA.initialize("G-ABC123DEF4");
