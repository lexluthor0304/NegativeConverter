# Offline output profiles

[Compact ICC Profiles](https://github.com/saucecontrol/Compact-ICC-Profiles/tree/bdd84663061bc4ae95ca70decff54f581e27f702/profiles)
supplies these three CC0 profiles. See LICENSE. The same bytes are embedded in
`src/silvercore/color/profiles.js` for local workers, including offline exports.
The ICC tests compare each embedded profile against this directory.

| File | SHA-256 |
|---|---|
| sRGB-v4.icc | `c56e1685d888f5edb92fe07f2750f387f8fe8e91b32ff8fb0b56bfbbb9458353` |
| DisplayP3-v4.icc | `cb51de38e482ee974c0c76b9689e16aad04bad16e226fed2f30c842d15ff3a3d` |
| AdobeCompat-v4.icc | `1e35b53d118eba6835a7bac06137ea87cd5ad6eee97b20a88b29ab6356b00e43` |

AdobeCompat is a compatible profile created by the Compact ICC Profiles project.
