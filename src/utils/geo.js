// 几何工具：地图多边形命中判断与中心点计算。
// 微信 map 的 polygons 没有独立点击事件，只能用 bind:tap 拿到点击经纬度后自己判断落在哪个多边形里。

// 射线法：判断点是否在多边形内。points 为 [{ latitude, longitude }]。
function pointInPolygon(point, points) {
    if (!Array.isArray(points) || points.length < 3) {
        return false;
    }
    const x = point.longitude;
    const y = point.latitude;
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const xi = points[i].longitude;
        const yi = points[i].latitude;
        const xj = points[j].longitude;
        const yj = points[j].latitude;
        const intersect = ((yi > y) !== (yj > y))
            && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersect) {
            inside = !inside;
        }
    }
    return inside;
}

// 找出点击位置命中的建筑。命中多个时取面积最小的（更具体的那个，例如园区里的楼栋）。
function hitTest(point, shapes) {
    let best = null;
    let bestArea = Infinity;
    for (const shape of shapes) {
        if (!pointInPolygon(point, shape.points)) {
            continue;
        }
        const area = polygonArea(shape.points);
        if (area < bestArea) {
            bestArea = area;
            best = shape;
        }
    }
    return best;
}

// 平面近似面积（度平方），只用于比较大小。
function polygonArea(points) {
    if (!Array.isArray(points) || points.length < 3) {
        return Infinity;
    }
    let sum = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        sum += (points[j].longitude * points[i].latitude) - (points[i].longitude * points[j].latitude);
    }
    return Math.abs(sum) / 2;
}

// 把数据库里的 [[lng, lat], ...] 转成 map 组件需要的 [{ latitude, longitude }]。
function outlineToPoints(outline) {
    if (!Array.isArray(outline)) {
        return [];
    }
    const points = [];
    for (const pair of outline) {
        if (!Array.isArray(pair) || pair.length < 2) {
            continue;
        }
        const longitude = Number(pair[0]);
        const latitude = Number(pair[1]);
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
            continue;
        }
        points.push({ latitude, longitude });
    }
    return points;
}

// 计算包围盒中心，用作地图定位与标签位置。
function polygonCenter(points) {
    if (!Array.isArray(points) || points.length === 0) {
        return null;
    }
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of points) {
        minLat = Math.min(minLat, p.latitude);
        maxLat = Math.max(maxLat, p.latitude);
        minLng = Math.min(minLng, p.longitude);
        maxLng = Math.max(maxLng, p.longitude);
    }
    return {
        latitude: (minLat + maxLat) / 2,
        longitude: (minLng + maxLng) / 2,
    };
}

module.exports = { pointInPolygon, hitTest, polygonArea, outlineToPoints, polygonCenter };
