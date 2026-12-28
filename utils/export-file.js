// 小程序内名单文件的生成与分享：真 .xlsx / CSV 兼容版 / 剪贴板表格兜底。
// 数据构造在 utils/roster.js，本模块只负责写文件与打开、转发、复制。
// 关键：wx.shareFileMessage 只能在用户点击手势内同步调用，写文件必须用 writeFileSync，
// 不能在 await / 异步回调之后再转发，否则真机会报「文件转发失败」。
const xlsx = require('./xlsx');
const roster = require('./roster');

function writeFile(filePath, data, encoding) {
    return new Promise((resolve, reject) => {
        const options = {
            filePath,
            data,
            success: resolve,
            fail: error => reject(new Error((error && error.errMsg) || '写入文件失败')),
        };
        if (encoding) options.encoding = encoding;
        wx.getFileSystemManager().writeFile(options);
    });
}

// 微信 FileSystemManager.writeFileSync 只接受位置参数 (filePath, data, encoding?)，
// 传对象会被当作 filePath 报「path must be a string」。
function writeFileSync(filePath, data, encoding) {
    const fs = wx.getFileSystemManager();
    if (encoding) fs.writeFileSync(filePath, data, encoding);
    else fs.writeFileSync(filePath, data);
}

function names(prefix, label, ext) {
    const stamp = roster.fileStamp();
    return {
        filePath: `${wx.env.USER_DATA_PATH}/${prefix}_${stamp}.${ext}`,
        fileName: `${label}_${stamp}.${ext}`,
    };
}

function workbook(sheets, prefix, label) {
    const buffer = xlsx.buildWorkbook(sheets);
    const file = names(prefix, label, 'xlsx');
    return writeFile(file.filePath, buffer).then(() => file);
}

function workbookSync(sheets, prefix, label) {
    const buffer = xlsx.buildWorkbook(sheets);
    const file = names(prefix, label, 'xlsx');
    writeFileSync(file.filePath, buffer);
    return file;
}

function textFile(content, prefix, label, ext, encoding) {
    const file = names(prefix, label, ext);
    return writeFile(file.filePath, content, encoding).then(() => file);
}

function copySheet(sheet) {
    wx.setClipboardData({ data: xlsx.toTsv(xlsx.tableRows(sheet)) });
}

// 优先在小程序内预览（右上角菜单可转发 / 保存），不支持时降级为转发文件。
// 同步调用 wx.openDocument，保持点击手势上下文；预览不可用时自动复制名单兜底。
function open(file, fallbackSheet) {
    return new Promise(resolve => {
        if (!wx.openDocument) { resolve(false); return; }
        wx.openDocument({
            filePath: file.filePath,
            fileType: 'xlsx',
            showMenu: true,
            success: () => resolve(true),
            fail: () => {
                if (fallbackSheet) {
                    copySheet(fallbackSheet);
                    wx.showToast({ title: '暂不支持预览，已复制名单，可直接粘贴到 Excel', icon: 'none' });
                }
                resolve(false);
            },
        });
    });
}

// 转发文件到微信：必须在点击手势内同步发起，失败时自动复制名单作为兜底。
function share(file, fallbackSheet) {
    return new Promise(resolve => {
        if (!wx.shareFileMessage) {
            if (fallbackSheet) copySheet(fallbackSheet);
            wx.showToast({
                title: fallbackSheet ? '当前环境不支持文件转发，已复制名单' : '当前环境不支持文件转发，请改用「复制名单」',
                icon: 'none',
            });
            resolve(false);
            return;
        }
        wx.shareFileMessage({
            filePath: file.filePath,
            fileName: file.fileName,
            success: () => resolve(true),
            fail: () => {
                if (fallbackSheet) copySheet(fallbackSheet);
                wx.showToast({
                    title: fallbackSheet ? '文件转发失败，已复制名单，可直接粘贴到 Excel' : '文件转发失败，请改用「复制名单」',
                    icon: 'none',
                });
                resolve(false);
            },
        });
    });
}

// 点击手势内一步完成「同步写 xlsx → 打开预览 / 转发」，不经过 await 断点。
function downloadWorkbookSync(sheets, prefix, label) {
    const file = workbookSync(sheets, prefix, label);
    const firstSheet = sheets && sheets[0];
    if (!wx.openDocument) {
        share(file, firstSheet);
        return file;
    }
    try {
        wx.openDocument({
            filePath: file.filePath,
            fileType: 'xlsx',
            showMenu: true,
            fail: () => {
                if (firstSheet) copySheet(firstSheet);
                wx.showToast({ title: '暂不支持预览，已复制名单，可直接粘贴到 Excel', icon: 'none' });
            },
        });
    } catch (error) {
        share(file, firstSheet);
    }
    return file;
}

function shareWorkbookSync(sheets, prefix, label) {
    const file = workbookSync(sheets, prefix, label);
    return share(file, sheets && sheets[0]);
}

async function downloadWorkbook(sheets, prefix, label) {
    const file = await workbook(sheets, prefix, label);
    const opened = await open(file, sheets && sheets[0]);
    if (!opened) await share(file, sheets && sheets[0]);
    return file;
}

async function shareWorkbook(sheets, prefix, label) {
    const file = await workbook(sheets, prefix, label);
    await share(file, sheets && sheets[0]);
    return file;
}

async function shareCsv(sheet, prefix, label) {
    const csv = xlsx.toCsv(xlsx.tableRows(sheet));
    const file = await textFile(csv, prefix, label, 'csv', 'utf8');
    await share(file, sheet);
    return file;
}

module.exports = {
    workbook,
    workbookSync,
    textFile,
    open,
    share,
    downloadWorkbook,
    downloadWorkbookSync,
    shareWorkbook,
    shareWorkbookSync,
    shareCsv,
    copySheet,
};
