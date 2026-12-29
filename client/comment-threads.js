export function orderComments(comments) {
  const commentIds = new Set(comments.map(c => c._id)), replies = new Map(), visited = new Set(), ordered = [];
  for (const comment of comments) {
    if (comment.parent && comment.parent !== comment._id && commentIds.has(comment.parent)) {
      if (!replies.has(comment.parent)) replies.set(comment.parent, []);
      replies.get(comment.parent).push(comment);
    }
  }
  const appendThread = root => {
    const pending = [{ comment: root, depth: 0 }];
    while (pending.length) {
      const { comment, depth } = pending.pop();
      if (visited.has(comment._id)) continue;
      visited.add(comment._id);
      ordered.push({ comment, depth });
      const children = replies.get(comment._id) || [];
      for (let i = children.length - 1; i >= 0; i--) pending.push({ comment: children[i], depth: depth + 1 });
    }
  };
  comments.filter(c => !c.parent || c.parent === c._id || !commentIds.has(c.parent)).forEach(appendThread);
  comments.forEach(appendThread);
  return ordered;
}
