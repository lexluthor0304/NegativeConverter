# Fonts of the interface

| Family | Version | From | Licence |
| --- | --- | --- | --- |
| National Park | 1.009 | https://github.com/benhoepner/National-Park | [SIL OFL 1.1](national-park-OFL.txt) |
| Resource Han Rounded CN, JP | 0.990 | https://github.com/CyanoHao/Resource-Han-Rounded | [SIL OFL 1.1](resource-han-rounded-OFL.txt) |

`negative2positive/src/assets/fonts/studio/` holds one weight of each, cut to the common
characters (GB 2312, JIS X 0208 and Latin) by `scripts/cut-ui-font-sources.py`. From these,
`scripts/build-ui-fonts.mjs` cuts the characters the interface uses whenever the app is built or
the dev server starts. Neither changes an outline.

SHA-256 of what they were cut from:

- `NationalPark.ttf` 17699dc82c52b177b95dec6805c8091ab79a965c866fa0f07ffa8672ddde0b5c
- `ResourceHanRoundedCN` (7z) e7005f7b4a7a0b8352d32c4a1358ff47564eb73be7fdb2db00d9f792755e9dc7
- `ResourceHanRoundedJP` (7z) 488d35ad77996504434fa5500f9fb84f6d0a6d1ae49e9b944a1ebfc016896d49
