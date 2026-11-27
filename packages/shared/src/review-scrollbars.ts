// Review lists and isolated prototype documents share one scroll treatment.
// Keep native controls in forced-colors mode and for non-review surfaces.
export const reviewScrollbarCss = `
[data-review-scrollbars="dark"] {
  --review-scroll-thumb: rgba(206, 218, 230, .30);
  --review-scroll-hover: rgba(218, 229, 239, .52);
}
@media (forced-colors: none) {
  @supports selector(::-webkit-scrollbar) {
    :where([data-review-scrollbars], [data-review-scrollbars] *) {
      scrollbar-width: auto;
      scrollbar-color: auto;
    }
    [data-review-scrollbars]::-webkit-scrollbar,
    [data-review-scrollbars] *::-webkit-scrollbar {
      width: 4px !important;
      height: 4px !important;
      background: transparent !important;
    }
    [data-review-scrollbars]::-webkit-scrollbar-track,
    [data-review-scrollbars] *::-webkit-scrollbar-track,
    [data-review-scrollbars]::-webkit-scrollbar-track-piece,
    [data-review-scrollbars] *::-webkit-scrollbar-track-piece,
    [data-review-scrollbars]::-webkit-scrollbar-corner,
    [data-review-scrollbars] *::-webkit-scrollbar-corner {
      background: transparent !important;
      box-shadow: none !important;
      border: 0 !important;
    }
    [data-review-scrollbars]::-webkit-scrollbar-button,
    [data-review-scrollbars] *::-webkit-scrollbar-button {
      display: none;
      width: 0;
      height: 0;
    }
    [data-review-scrollbars]::-webkit-scrollbar-thumb,
    [data-review-scrollbars] *::-webkit-scrollbar-thumb {
      border: 0 !important;
      border-radius: 99px !important;
      background: var(--review-scroll-thumb, rgba(71, 85, 99, .28)) !important;
    }
    [data-review-scrollbars]::-webkit-scrollbar-thumb:hover,
    [data-review-scrollbars] *::-webkit-scrollbar-thumb:hover {
      background: var(--review-scroll-hover, rgba(71, 85, 99, .48)) !important;
    }
  }
  @supports not selector(::-webkit-scrollbar) {
    :where([data-review-scrollbars], [data-review-scrollbars] *) {
      scrollbar-width: thin;
      scrollbar-color: var(--review-scroll-thumb, rgba(71, 85, 99, .28)) transparent;
    }
  }
}
`;
