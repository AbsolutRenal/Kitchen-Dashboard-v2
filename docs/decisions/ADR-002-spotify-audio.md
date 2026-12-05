# ADR-002: Where Spotify sound comes from

Status: **accepted** (Dec 5 2026): sound works on the Pi with the in-page Web Playback SDK; plan B (librespot) not needed.

## Problem

V1 used the Spotify Web Playback SDK: the dashboard page itself becomes the
Spotify device « Kitchen Dashboard ». This needs Widevine in Chromium, and real
sound on the Pi was never confirmed.

(The first version of ADR-001 would have unloaded the dashboard page while a
recipe site was open, stopping the music. With recipes now rendered inside the
dashboard, the page is never unloaded: that problem is gone.)

## Options

| Option | Notes |
|---|---|
| A. Web Playback SDK in the dashboard page (V1 design) | Needs Widevine (`libwidevinecdm0` on Raspberry Pi OS). Simplest. |
| B. librespot (Raspotify) Spotify Connect daemon; the UI drives it through the Web API (`/me/player`) | No Widevine, audio independent of the browser. One more service to install. Same OAuth and API routes. |

## Plan

Run prototype 2 (`/spotify`) on the Pi. If Widevine loads and sound is heard,
keep **A**. If not, switch to **B**: prototype 2 already lists Spotify Connect
devices and can play on a Raspotify device to check it.
