<div align="center">

# Sushi Slice

<img src="assets/tile.png" alt="Sushi Slice — Spin Slaughter" width="420" />

**A dig-and-reveal game from Spin Slaughter.**
*Slice the board. Reveal the roll.*

### Play Sushi Fresh (source project: Sushi Slice)

**[Play on Stake.us](https://stake.us/casino/games/spinslaughter-sushi-fresh) · [Play on Stake.com](https://stake.com/casino/games/spinslaughter-sushi-fresh)**

[All Spin Slaughter games](https://stake.us/casino/group/spin-slaughter) · [Source catalogue](https://github.com/chaosxcode/spin-slaughter) · [Ask me on X](https://x.com/SpinSlaughter)

</div>

---

## About

**Sushi Slice** is a sushi-themed **dig-and-reveal** game built on Spin Slaughter's **Hoard Sweeper** engine — the same Minesweeper-inspired core as *Gold Digga*, re-plated for the sushi counter. **Slice through the board**, uncover tiles, read the **Signal** meter, and bank your run before it's over, with feature digs and Loot rewards along the way.

It's a **social-casino** title — play is in Stake Cash / Gold Coins (`SC` / `GC`), no real-money wagering.

## Gameplay

![Sushi Slice — mystery tiles, the Slice multiplier meter, and the chef mascot](assets/screenshot.png)

## Game facts

| | |
|---|---|
| **Type** | Dig-and-reveal grid (Minesweeper-inspired) — Spin Slaughter's "Hoard Sweeper" engine, sushi re-theme |
| **Core loop** | Reveal tiles · read the **Signal** meter · collect multipliers · bank before trouble |
| **Bonus digs** | Feature sweeps with extra reveals + Loot rewards |
| **RTP** | Tuned to the studio's 96.5% standard |
| **Currency** | Social — `SC` / `GC` |
| **Studio** | Spin Slaughter |

## Tech

**Frontend** — TypeScript "Hoard Sweeper" engine (Vite), sushi re-theme, social-mode compliant.

**Math** — Python engine on the Stake Engine `math-sdk` (`games/sweeper` lineage).

## Repository layout

```
frontend/   TypeScript "Hoard Sweeper" game source (hoardsweeper/)
math/        Stake Engine math-sdk model source (games/sweeper)
assets/      cover art
```

> **Note:** this repo holds **source only**. Built bundles, `node_modules`, Python virtualenvs,
> and the generated math data (multi-GB book/lookup files) are intentionally excluded.

---

<div align="center">
<sub>© Spin Slaughter. Sushi Slice is a social-casino game. This repository contains game source for reference; it is not a standalone playable build.</sub>
</div>


## Open source for the next builder

I'm sharing this frontend and math source because practical Stake game examples were hard to find when I started. I want the next beginner to have a real project to learn from.

If you enjoy the game, please share it. If the code helps, star the repo or send it to someone learning. Questions? Reach me on [@SpinSlaughter](https://x.com/SpinSlaughter); I'm happy to help where I can.
