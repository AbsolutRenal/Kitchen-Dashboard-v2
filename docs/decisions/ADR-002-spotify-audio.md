# ADR-002: Where Spotify sound comes from

Status: **open**, waiting for the test on the Pi.

## Problem

V1 used the Spotify Web Playback SDK: the dashboard page itself becomes the
Spotify device « Kitchen Dashboard ». This needs Widevine in Chromium, and real
sound on the Pi was never confirmed.

ADR-001 adds a second constraint: when a recipe site is open, the dashboard
page is unloaded. If the sound comes from the page (Web Playback SDK), **the
music stops every time a recipe is opened**, and the SDK device disappears
until the dashboard is back.

## Options

| Option | Sound keeps playing on recipe sites | Notes |
|---|---|---|
| A. Web Playback SDK in the dashboard page | **No** (page unloaded) | Needs Widevine. Simplest code. |
| B. Web Playback SDK in the extension's offscreen document | Yes, in theory | Needs Widevine; offscreen documents are meant for this kind of job, but EME inside them is unproven. |
| C. librespot (Raspotify) Spotify Connect daemon on the Pi; the UI drives it through the Web API (`/me/player`) | Yes | No Widevine, no browser involved in audio. One more service to install. Same OAuth and same API routes as V1. |

## Plan

1. Run prototype 2 (`/spotify`) on the Pi: does Widevine load, does the SDK
   device appear, do we hear sound?
2. Whatever the answer, option A alone does not meet the « music never
   interrupted » goal once ADR-001 is adopted. Recommended target: **C**,
   with the dashboard UI unchanged (bubble, mini player, playlists all talk to
   the Web API). Prototype 2 tells us whether A/B stay available as a
   fallback.

Decision to be taken with the user after the Pi test.
