// Real geometry, read honestly.
//
// A conflict zone is an AREA, not a point. The modal used to print one
// hard-coded coordinate for every zone, which put the "Deep South Security
// Belt" — a polygon drawn between 5.4 and 7.35 north — a thousand kilometres
// from where it actually is, under a label that read like a survey point.
//
// These helpers read the geometry of the polygon that was actually clicked.
// Nothing here invents a coordinate: every number comes from the GeoJSON
// feature, and a feature without usable geometry yields null — a blank
// answer is honest, a wrong one is not.
window.PirchAreaGeometry = {
  // The bounding box of a GeoJSON geometry, in degrees.
  bounds: function (geometry) {
    if (!geometry || !geometry.coordinates) return null;
    var minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    var walk = function (c) {
      if (!c) return;
      if (typeof c[0] === 'number') {
        var lng = c[0], lat = c[1];
        if (typeof lat !== 'number' || typeof lng !== 'number') return;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        return;
      }
      for (var i = 0; i < c.length; i++) walk(c[i]);
    };
    walk(geometry.coordinates);
    if (minLat === Infinity) return null;
    return { minLat: minLat, maxLat: maxLat, minLng: minLng, maxLng: maxLng };
  },

  // The middle of the drawn area. This describes where the zone is; it is
  // not a pin for anything inside it, and it is never shown as one.
  centre: function (geometry) {
    var b = window.PirchAreaGeometry.bounds(geometry);
    if (!b) return null;
    return { lat: (b.minLat + b.maxLat) / 2, lng: (b.minLng + b.maxLng) / 2 };
  },

  // A readable extent, e.g. "5.40–7.35°N, 100.65–102.35°E".
  extentLabel: function (bounds) {
    if (!bounds) return '';
    return bounds.minLat.toFixed(2) + '–' + bounds.maxLat.toFixed(2) + '°N, '
      + bounds.minLng.toFixed(2) + '–' + bounds.maxLng.toFixed(2) + '°E';
  },
};
