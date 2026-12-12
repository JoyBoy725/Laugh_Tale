// 列表装饰：给一批帖子行补齐图片签名地址与「我的互动状态」，输出可直接渲染的字段。
const { social, upload } = require('./data');
const { formatPost } = require('./format');

function toSet(rows, key) {
    const map = {};
    for (const row of (rows || [])) {
        map[row[key]] = true;
    }
    return map;
}

// extra 可以是对象（所有帖子共用）或函数 (row) => 对象（逐条不同，例如学校名）。
async function decoratePosts(rows, extra) {
    const list = Array.isArray(rows) ? rows : [];
    if (list.length === 0) {
        return [];
    }
    const ids = list.map((row) => row.id);
    const [liked, collected, images] = await Promise.all([
        social.myLikedPostIds(ids),
        social.myCollectedPostIds(ids),
        Promise.all(list.map((row) => upload.resolveImages(row.images))),
    ]);
    const likedMap = toSet(liked.data, 'post_id');
    const collectedMap = toSet(collected.data, 'post_id');
    return list.map((row, index) => {
        const options = typeof extra === 'function' ? extra(row) : (extra || {});
        const resolved = images[index];
        return formatPost(row, Object.assign({
            liked: !!likedMap[row.id],
            collected: !!collectedMap[row.id],
            imageUrls: (resolved && resolved.data) || [],
        }, options));
    });
}

module.exports = { decoratePosts };
