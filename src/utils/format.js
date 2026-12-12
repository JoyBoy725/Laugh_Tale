// 展示层格式化：把数据库行转成页面可直接渲染的字段，避免在 WXML 里写复杂表达式。
const { SECTION_NAMES, POST_STATUS_NAMES, BOUNTY_STATUS_NAMES } = require('./constants');

function pad(n) {
    return n < 10 ? `0${n}` : `${n}`;
}

function formatTime(iso) {
    if (!iso) {
        return '';
    }
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    const now = new Date();
    const diff = (now.getTime() - date.getTime()) / 1000;
    if (diff < 60) {
        return '刚刚';
    }
    if (diff < 3600) {
        return `${Math.floor(diff / 60)} 分钟前`;
    }
    if (diff < 86400) {
        return `${Math.floor(diff / 3600)} 小时前`;
    }
    if (diff < 86400 * 7) {
        return `${Math.floor(diff / 86400)} 天前`;
    }
    const sameYear = date.getFullYear() === now.getFullYear();
    if (sameYear) {
        return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    }
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDateTime(iso) {
    if (!iso) {
        return '';
    }
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) {
        return '';
    }
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatMoney(amount) {
    const value = Number(amount) || 0;
    if (value === 0) {
        return '0';
    }
    return Number.isInteger(value) ? `${value}` : value.toFixed(2);
}

// 建筑详情条目的价格：NULL（没填）返回空串，界面据此不显示价格。
// 整数显示「12」，有小数显示「12.50」—— 食堂标价格用，统一带「元」。
function formatPrice(price) {
    if (price === null || price === undefined || price === '') {
        return '';
    }
    const value = Number(price);
    if (!Number.isFinite(value)) {
        return '';
    }
    return `¥${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

// extra: { imageUrls, schoolName, liked, collected, isMine }
function formatPost(row, extra) {
    const options = extra || {};
    const tags = Array.isArray(row.tags) ? row.tags : [];
    const images = Array.isArray(row.images) ? row.images : [];
    const imageUrls = Array.isArray(options.imageUrls) ? options.imageUrls : [];
    return {
        id: row.id,
        ownerId: row.owner_id,
        ownerName: row.owner_name || '微信用户',
        schoolId: row.school_id,
        schoolName: options.schoolName || '',
        buildingId: row.building_id || null,
        buildingName: row.building_name_snapshot || '',
        section: row.section,
        sectionName: SECTION_NAMES[row.section] || row.section,
        title: row.title,
        content: row.content || '',
        tags,
        hasTags: tags.length > 0,
        images: imageUrls.filter((url) => !!url),
        imageCount: images.length,
        status: row.status,
        statusName: POST_STATUS_NAMES[row.status] || row.status,
        isApproved: row.status === 'approved',
        isPending: row.status === 'pending',
        isRejected: row.status === 'rejected',
        bountyType: row.bounty_type,
        hasBounty: row.bounty_type !== 'none',
        bountyAmount: formatMoney(row.bounty_amount),
        bountyStatus: row.bounty_status,
        bountyStatusName: BOUNTY_STATUS_NAMES[row.bounty_status] || '',
        hotPaid: !!row.hot_paid,
        hotRank: row.hot_rank === null || row.hot_rank === undefined ? null : Number(row.hot_rank),
        likeCount: row.like_count || 0,
        commentCount: row.comment_count || 0,
        collectCount: row.collect_count || 0,
        rejectReason: row.reject_reason || '',
        liked: !!options.liked,
        collected: !!options.collected,
        isMine: !!options.isMine,
        timeText: formatTime(row.created_at),
        createdAtText: formatDateTime(row.created_at),
        createdAt: row.created_at,
    };
}

// 把 AI 回答里的 [详情#71] / [帖子#12] / [建筑#3] 拆成可点击片段，供问答框渲染。
function parseCitations(text) {
    const source = text || '';
    const segments = [];
    const regex = /\[(详情|帖子|建筑)#(\d+)\]/g;
    const types = { 详情: 'detail', 帖子: 'post', 建筑: 'building' };
    let last = 0;
    let match = regex.exec(source);
    while (match) {
        if (match.index > last) {
            segments.push({ type: 'text', text: source.slice(last, match.index) });
        }
        segments.push({
            type: types[match[1]] || 'text',
            id: Number(match[2]),
            text: match[0],
        });
        last = regex.lastIndex;
        match = regex.exec(source);
    }
    if (last < source.length) {
        segments.push({ type: 'text', text: source.slice(last) });
    }
    return segments;
}

module.exports = { formatTime, formatDateTime, formatMoney, formatPrice, formatPost, parseCitations };
