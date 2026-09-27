type RequestMessage = {
  id: number;
  indices: Uint16Array | Uint32Array;
};

type ResponseMessage = {
  id: number;
  labels?: Int32Array;
  sizes?: Int32Array;
  error?: string;
};

function buildLabels(indices: Uint16Array | Uint32Array) {
  const triangleCount = Math.floor(indices.length / 3);
  if (!triangleCount) return { labels: new Int32Array(), sizes: new Int32Array() };

  let maxVertex = 0;
  for (let i = 0; i < indices.length; i += 1) if (indices[i] > maxVertex) maxVertex = indices[i];

  const parent = new Int32Array(triangleCount);
  const rank = new Uint8Array(triangleCount);
  for (let i = 0; i < triangleCount; i += 1) parent[i] = i;

  const find = (x: number) => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    while (parent[x] !== x) {
      const next = parent[x];
      parent[x] = root;
      x = next;
    }
    return root;
  };

  const union = (a: number, b: number) => {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) [ra, rb] = [rb, ra];
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra] += 1;
  };

  const firstTriangleForVertex = new Int32Array(maxVertex + 1);
  firstTriangleForVertex.fill(-1);

  for (let tri = 0; tri < triangleCount; tri += 1) {
    const base = tri * 3;
    for (let corner = 0; corner < 3; corner += 1) {
      const vertex = indices[base + corner];
      const previous = firstTriangleForVertex[vertex];
      if (previous >= 0) union(tri, previous);
      else firstTriangleForVertex[vertex] = tri;
    }
  }

  const rootToLabel = new Map<number, number>();
  const labels = new Int32Array(triangleCount);
  const sizeList: number[] = [];
  for (let tri = 0; tri < triangleCount; tri += 1) {
    const root = find(tri);
    let label = rootToLabel.get(root);
    if (label === undefined) {
      label = rootToLabel.size;
      rootToLabel.set(root, label);
      sizeList[label] = 0;
    }
    labels[tri] = label;
    sizeList[label] += 1;
  }
  return { labels, sizes: Int32Array.from(sizeList) };
}

self.onmessage = (event: MessageEvent<RequestMessage>) => {
  try {
    const { id, indices } = event.data;
    const { labels, sizes } = buildLabels(indices);
    const response: ResponseMessage = { id, labels, sizes };
    self.postMessage(response, { transfer: [labels.buffer, sizes.buffer] });
  } catch (error) {
    const response: ResponseMessage = { id: event.data.id, error: error instanceof Error ? error.message : "Falha ao analisar ilhas da malha." };
    self.postMessage(response);
  }
};
