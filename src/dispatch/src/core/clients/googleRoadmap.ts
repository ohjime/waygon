/// <reference types="google.maps" />
// Keep Google's labelled roads, landmarks, land use and water. Only our
// overlays (route, drivers or zones) differ between Dispatch screens.
export const roadMap = {
  mapTypeId: 'roadmap',
  colorScheme: 'LIGHT',
  mapTypeControl: false,
  zoom: 11,
} satisfies google.maps.MapOptions
