export const poiPhotoUrl = (poi, baseUrl) => `${baseUrl}/poi-photo/${poi.id}`;
export const poiPhotoSource = (poi, baseUrl, token) => ({
  uri: poiPhotoUrl(poi, baseUrl),
  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
});
