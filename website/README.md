# Documentation site

[Docusaurus](https://docusaurus.io) site of corral, published on GitHub Pages: https://flipova.github.io/corral/

It is **generated** from the public documents of `documentation/` :

```bash
corral docs docusaurus --repo corral          # regenerates docs/, sidebars.ts, the brand style and the images
corral docs docusaurus --repo corral --check  # exit 1 if the site is no longer up to date (for CI)
```

Do not edit `docs/`, `sidebars.ts`, `src/css/brand.css` or `static/`: they are rewritten. `docusaurus.config.ts`,
`package.json`, `src/css/custom.css` belong to you. Local preview: `npm install && npm start`.
