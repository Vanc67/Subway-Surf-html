# DOOM for NES: E1M1 prototype

This folder contains the MIT-licensed `DoomNes` WAD-to-ROM builder. It converts
the E1M1 shareware episode into two NES rail-shooter ROMs, targeting MMC3 and
MMC5 mappers. This is a playable, reduced port slice, not the complete DOS
DOOM campaign or a free-roaming first-person engine.

The port sources do not vendor a WAD copy. The builder reads a local WAD path;
use the repository's `DOOM1.WAD` if it is present in your checkout, or another
WAD you are entitled to use:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r doom-nes/requirements.txt
.venv/bin/python doom-nes/build_roms.py --wad path/to/DOOM1.WAD --out doom-nes/output
```

The builder writes `doom_rail_mmc3.nes` and `doom_rail_mmc5.nes` in the output
directory. Mesen is recommended for the MMC5 build; the MMC3 ROM also targets
standard MMC3-compatible emulators. Generated ROMs and compiled WAD data are
kept out of Git.

The upstream compiler and 6502 engine are by
[rfritch/DoomNes](https://github.com/rfritch/DoomNes), vendored from revision
`196443f9baeffe269d2701d2355f64b4f47567ef` under the included MIT license. The
browser IDE can inspect a locally selected WAD and run a built ROM; ROM
compilation currently runs through the Python command above, not inside the browser.

The browser ROM preview uses JSNES 3.1.0, licensed under Apache 2.0 in
`vendor/JSNES-LICENSE`. Its APU audio is currently muted.
