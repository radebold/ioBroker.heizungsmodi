/**
 * Generate the offline Admin Help tab from README.md / README_DE.md.
 * Only the Markdown subset used in these guides is needed. HTML from the
 * source is escaped, links are restricted to HTTPS, and no browser script
 * or remote content is embedded. No extra runtime or build dependency.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';

const root = new URL('../', import.meta.url);
const repo = 'https://github.com/radebold/ioBroker.heizungsmodi/blob/main/';
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
function inline(text) {
    // Match markup before escaping, so a code span is never interpreted again.
    const re = /(`[^`\n]+`|\[[^\]\n]+\]\([^\s)]+\)|\*\*[^*\n]+\*\*)/g;
    let out = '', index = 0;
    for (const match of text.matchAll(re)) {
        out += escape(text.slice(index, match.index));
        const token = match[0];
        if (token.startsWith('`')) {
            out += '<code style="font-size:0.93em;overflow-wrap:anywhere;background:rgba(127,127,127,.12);padding:1px 3px;border-radius:3px;">' + escape(token.slice(1, -1)) + '</code>';
        } else if (token.startsWith('**')) {
            out += '<strong>' + inline(token.slice(2, -2)) + '</strong>';
        } else {
            const [,label,href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
            let url;
            try { url = new URL(href, repo); } catch { /* show link text only */ }
            out += url?.protocol === 'https:' ?
                '<a href="' + escape(url.href) + '" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;">' + inline(label) + '</a>' : inline(label);
        }
        index = match.index + token.length;
    }
    return out + escape(text.slice(index));
}

const listItem = /^([ \t]*)([-*]|\d+\.)[ \t]+(.+)$/;
const heading = /^(#{1,6})[ \t]+(.+)$/;
const tableDivider = /^\s*\|\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const isTable = (lines, i) => lines[i]?.trim().startsWith('|') && tableDivider.test(lines[i+1] ?? '');
const isBlock = (lines, i) => !lines[i]?.trim() || heading.test(lines[i]) ||
    (lines[i].startsWith('```') || listItem.test(lines[i]) || isTable(lines, i));
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(v=>v.trim());

function list(lines, start) {
    const first = listItem.exec(lines[start]);
    const indent = first[1].length;
    const ordered = /\d+\./.test(first[2]);
    const type = ordered ? 'ol' : 'ul';
    let html = '<' + type + (ordered ? ' start="' + Number.parseInt(first[2],10) + '"' : '') + ' style="padding-left:24px;margin:8px 0 16px;">';
    let i = start;
    while (i < lines.length) {
        const m = listItem.exec(lines[i]);
        if (!m || m[1].length !== indent || /\d+\./.test(m[2]) !== ordered) break;
        html += '<li style="margin:5px 0;">' + inline(m[3]);
        i++;
        while (i < lines.length) {
            const child = listItem.exec(lines[i]);
            if (child && child[1].length > indent) {
                const nested = list(lines, i);
                html += nested.html;
                i = nested.next;
            } else if (lines[i].trim() && /^\s+/.test(lines[i]) && !child) {
                html += ' ' + inline(lines[i].trim()); i++;
            } else break;
        }
        html += '</li>';
    }
    return {html:html + '</' + type + '>',next:i};
}

function markdownToHtml(markdown) {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const parts = ['<div style="max-width:1180px;width:100%;box-sizing:border-box;font-size:14px;line-height:1.6;overflow-wrap:anywhere;padding:8px 12px 28px 0;">'];
    for (let i=0; i<lines.length;) {
        const line = lines[i];
        if (!line.trim()) { i++; continue; }
        const h = heading.exec(line);
        if (h) {
            const n = h[1].length, size = n === 1 ? 25 : n === 2 ? 19 : 16;
            parts.push('<h' + n + ' style="font-size:' + size + 'px;line-height:1.35;font-weight:600;margin:' + (n===1?'6px':'24px') + ' 0 12px;' + (n===2?'padding-bottom:7px;border-bottom:1px solid rgba(127,127,127,.35);':'') + '">' + inline(h[2]) + '</h' + n + '>');
            i++; continue;
        }
        if (line.startsWith('```')) {
            i++; const body=[];
            while (i<lines.length && !lines[i].startsWith('```')) body.push(lines[i++]);
            if (i===lines.length) throw new Error('Unclosed Markdown code fence');
            i++;
            parts.push('<pre style="font-size:13px;line-height:1.5;overflow-x:auto;background:rgba(127,127,127,.12);border-radius:5px;padding:12px;margin:12px 0 18px;"><code>' + escape(body.join('\n')) + '</code></pre>');
            continue;
        }
        if (isTable(lines,i)) {
            const style='padding:8px 10px;text-align:left;vertical-align:top;border:1px solid rgba(127,127,127,.30);';
            const header=cells(line);
            parts.push('<div style="overflow-x:auto;margin:12px 0 18px;"><table style="width:100%;border-collapse:collapse;font-size:13px;"><thead><tr>' + header.map(cell=>'<th scope="col" style="'+style+'background:rgba(127,127,127,.15);">'+inline(cell)+'</th>').join('') + '</tr></thead><tbody>');
            i+=2;
            while(i<lines.length && lines[i].trim().startsWith('|')){
                const row=cells(lines[i++]);
                if(row.length!==header.length) throw new Error('Inconsistent Markdown table columns');
                parts.push('<tr>'+row.map(cell=>'<td style="'+style+'">'+inline(cell)+'</td>').join('')+'</tr>');
            }
            parts.push('</tbody></table></div>'); continue;
        }
        if (listItem.test(line)) {
            const block=list(lines,i);parts.push(block.html);i=block.next;continue;
        }
        const paragraph=[line.trim()];i++;
        while(i<lines.length && !isBlock(lines,i)) paragraph.push(lines[i++].trim());
        parts.push('<p style="margin:0 0 12px;">'+inline(paragraph.join(' '))+'</p>');
    }
    return parts.join('\n')+'</div>';
}

const configPath = new URL('admin/jsonConfig.json', root);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const items=config.items.help.items;
const html={
    de: markdownToHtml(readFileSync(new URL('README_DE.md',root),'utf8')),
    en: markdownToHtml(readFileSync(new URL('README.md',root),'utf8')),
};
const expected={type:'staticText',format:'html',text:html,newLine:true,sm:12};
if(process.argv.includes('--check')){
    if(JSON.stringify(items._documentation)!==JSON.stringify(expected)){
        console.error('Embedded Help is out of sync. Run npm run docs:admin.');
        process.exitCode=1;
    } else console.log('Offline Help matches both Markdown guides.');
} else {
    items._documentation=expected;
    writeFileSync(configPath, JSON.stringify(config,null,2)+'\n');
    console.log('Generated German and English offline Help.');
}
