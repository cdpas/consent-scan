# Sites with ads

consent-scan does not replace a certified consent tool for ads. This page says when you need one and how to use both together.

## Do you need one?

- **You show ads on your site** with Google AdSense or Ad Manager to visitors in the EEA, the UK or Switzerland: yes, for **personalised** ads.
  Google [requires](https://support.google.com/adsense/answer/13554116) a consent tool that it has certified and that supports the IAB's
  Transparency and Consent Framework (TCF). Without one, Google may still show non-personalised or limited ads where that is supported.
- **You advertise with Google Ads** and only measure conversions on your site: that rule is for sites that show ads. The consent-scan banner
  sends your visitors' choices to Google through Consent Mode v2.
- **Another ad network**: ask it. Many also want a TCF signal.

consent-scan is not a TCF tool: those have to register with [IAB Europe](https://iabeurope.eu/join-the-tcf/), pass its test and pay a yearly fee.

## The simplest way

Use one consent tool for the whole site, and only one banner:

1. Set up a certified tool. In AdSense, **Privacy & messaging** has Google's own
   ["European regulations" message](https://support.google.com/adsense/answer/10961068). Or choose another tool from Google's list of certified ones.
2. Remove the consent-scan banner: do not import `consent/init.js` (Astro: `consentScan({ banner: false })`). Two banners ask twice and can disagree.
3. Let that tool control your **other** services too. Google's message can pass the choice to Google Analytics when you turn on
   [consent mode](https://support.google.com/adsense/answer/16053245) in its settings. It does not hold back your YouTube videos, Meta Pixel or chat by itself: check how your tool does that.
4. Keep consent-scan for the rest, with this in `consent.config.json`:

```json
{ "blocking": "external" }
```

`check` then still fails for services and hosts that nobody classified, and `generate` still writes the cookie list for your policy. It no longer
reports tags that load before consent, because the other tool decides that in the browser. To test it there, run `consent-scan runtime --live` on a staging
copy, with the buttons of your tool in the config:

```json
{ "runtime": { "acceptSelector": "#your-accept-button", "rejectSelector": "#your-reject-button" } }
```

This page explains the technical side. It is not legal advice, and Google's and the IAB's rules change: read theirs before you go live.
