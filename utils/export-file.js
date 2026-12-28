// 小程序内名单文件的生成与分享：真 .xlsx / CSV 兼容版 / 剪贴板表格兜底。
// 数据构造在 utils/roster.js，本模块只负责写文件与打开、转发、复制。
// 关键：wx.shareFileMessage 只能在用户点击手势内同步调用，且部分微信版本/PC 端不支持；
// 统一走「同步写 xlsx → wx.openDocument(showMenu:true)」，右上角菜单可直接转发/保存，
// 任何环境打不开时自动复制名单内容，保证不会卡在失败提示。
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

function copyFallback(sheet, title) {
    if (sheet) copySheet(sheet);
    wx.showToast({ title, icon: 'none' });
}

// 在点击手势内同步打开文档预览（右上角菜单可转发给微信好友 / 保存到手机）。
// 无 openDocument 能力时退回到 shareFileMessage；仍失败则自动复制名单。
function openDocumentSync(file, fallbackSheet) {
    if (!wx.openDocument) {
        if (wx.shareFileMessage) {
            wx.shareFileMessage({
                filePath: file.filePath,
                fileName: file.fileName,
                fail: () => copyFallback(fallbackSheet, '名单已复制，可直接粘贴到微信发送'),
            });
        } else {
            copyFallback(fallbackSheet, '名单已复制，可直接粘贴到微信发送');
        }
        return false;
    }
    try {
        wx.openDocument({
            filePath: file.filePath,
            fileType: 'xlsx',
            showMenu: true,
            fail: () => copyFallback(fallbackSheet, '名单已复制，可直接粘贴到 Excel 或微信'),
        });
        return true;
    } catch (error) {
        copyFallback(fallbackSheet, '名单已复制，可直接粘贴到 Excel 或微信');
        return false;
    }
}

function open(file, fallbackSheet) {
    return new Promise(resolve => {
        if (!wx.openDocument) { resolve(false); return; }
        wx.openDocument({
            filePath: file.filePath,
            fileType: 'xlsx',
            showMenu: true,
            success: () => resolve(true),
            fail: () => {
                copyFallback(fallbackSheet, '名单已复制，可直接粘贴到 Excel 或微信');
                resolve(false);
            },
        });
    });
}

function share(file, fallbackSheet) {
    return new Promise(resolve => {
        if (!wx.shareFileMessage) {
            copyFallback(fallbackSheet, '名单已复制，可直接粘贴到微信发送');
            resolve(false);
            return;
        }
        wx.shareFileMessage({
            filePath: file.filePath,
            fileName: file.fileName,
            success: () => resolve(true),
            fail: () => {
                copyFallback(fallbackSheet, '名单已复制，可直接粘贴到微信发送');
                resolve(false);
            },
        });
    });
}

// 点击手势内一步完成「同步写 xlsx → 打开预览 / 转发」，不经过 await 断点。
function downloadWorkbookSync(sheets, prefix, label) {
    return openDocumentSync(workbookSync(sheets, prefix, label), sheets && sheets[0]);
}

function shareWorkbookSync(sheets, prefix, label) {
    return openDocumentSync(workbookSync(sheets, prefix, label), sheets && sheets[0]);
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
