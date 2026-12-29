export function connectorEndpoints(connector, objectsById) {
  const from = objectsById[connector.from], to = objectsById[connector.to];
  return from && to
    ? [from.x + from.w / 2, from.y + from.h / 2, to.x + to.w / 2, to.y + to.h / 2]
    : [connector.x, connector.y, connector.x + connector.w, connector.y + connector.h];
}

export function connectorLabelBounds(points) {
  return { x: (points[0] + points[2]) / 2 - 60, y: (points[1] + points[3]) / 2 - 20, w: 120, h: 40 };
}
