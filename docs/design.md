# Design: zen, in blocks

Chosen by the user in December 2026 from the mockups in the project files
(`kitchen-v2/maquettes-blocs/`, zen pages). Replaces the dark glass design with
a tab bar and a music bubble.

- **Palette:** paper background (gradient #F7E6D8 → #F4F1EA → #EDEAE2), ink
  #2B2B2B, muted #8B867C, sage #8A9A84 for actions, terracotta #C9805F for time
  and alerts, white cards (radius 22 px, soft warm shadow).
- **Type:** Caladea (serif) for titles and the cooking step; Inter (variable)
  for the rest; thin Inter (weight 200) for the clock and timers. Fonts are
  local (`assets/fonts`, OFL / Apache 2.0).
- **Navigation:** the home is a board of blocks (clock + greeting, search,
  « Reprendre » or carnet, player, timer). Every other screen is pushed and has
  « ← <where it goes back> » at the top left; the cooking mode has « ✕ Quitter ». A round 🏠 button next to it goes straight home when « ← » does not. The recipe column scrolls under these buttons and the player strip, behind a frosted (blurred) band. Every search field shows a round ✕ at its right as soon as it holds text.
  No tab bar, no bubble.
- **Player:** a block on the home, a compact strip at the bottom left of the
  recipe screens (results, recipe, cooking mode, carnet), the full player on
  the music screen (only there: shuffle and volume).
- **Touch:** every target is at least 44 px high (36 px for chips).
- **Next (phase 2):** weather on the home, shopping list (with a QR code for
  the phone), AI suggestions « j'ai des courgettes… ». Néo-brutalisme could
  come back as a second theme.
