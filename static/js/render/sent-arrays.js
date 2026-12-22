// The page's copy of a shape that never changes goes once the graphics card has its own. The street is over
// 100 MB of such numbers, which a phone's browser may close the page for. Only for shapes nothing reads or adds to
// after they are first drawn: a lost graphics device reloads the page (main.js), so it never needs them again.

// Let `geometry`'s arrays go as each is sent, and those of any other index it is drawn with.
export function letGoOnceSent(geometry, indices = []) {
  for (const attribute of [geometry.index, ...Object.values(geometry.attributes), ...indices])
    attribute?.onUpload(letGo);
}

// (Three calls it as the attribute's own, just after sending it, and keeps the count and the size of a number)
function letGo() {
  this.sentBytes = this.array.byteLength;
  this.array = new this.array.constructor(0);
}

// What an attribute takes on the graphics card, whether or not the page still has a copy.
export const attributeBytes = (attribute) => attribute?.sentBytes ?? attribute?.array?.byteLength ?? 0;
