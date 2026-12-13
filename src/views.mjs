import { dateLabel, monthDates, monthLabel, saveTimeLabel, weekdayLabel } from './dates.mjs';

export const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function frame(app, content, { session, title } = {}) {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title || app.label)} · 하루기록</title>
  <link rel="stylesheet" href="/assets/diary.css?v=2">
  <script src="/assets/diary.js?v=2" defer></script>
</head>
<body${session ? ' data-signed-in="true"' : ''}>
  <div id="haru-diary">
    <header class="haru-header">
      <a class="haru-brand" href="/">하루기록</a>
      ${session ? `<nav aria-label="서비스 이동">
        <a href="${app.origins.write}/"${app.key === 'write' ? ' aria-current="page"' : ''}>오늘 쓰기</a>
        <a href="${app.origins.archive}/"${app.key === 'archive' ? ' aria-current="page"' : ''}>지난 일기 보기</a>
      </nav>
      <div class="haru-account">
        <span class="haru-name">${escapeHtml(session.display_name)}</span>
        <form action="/logout" method="post">
          <input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">
          <button type="submit" id="haru-sign-out">로그아웃</button>
        </form>
      </div>` : ''}
    </header>
    <main>${content}</main>
  </div>
</body>
</html>`;
}

export function composePage(app, session, date, { entry, submitted, error } = {}) {
  const [year, month, day] = date.split('-').map(Number);
  const draft = submitted ?? (entry ? `${entry.title}\n${entry.body}` : '');
  const status = error || (entry?.updatedAt ? `저장됨 · ${saveTimeLabel(entry.updatedAt)}` : (entry ? '저장됨' : ''));
  const state = error ? 'error' : (entry ? 'saved' : '');
  return frame(app, `<section id="haru-compose">
  <h1 class="haru-visually-hidden">오늘 쓰기</h1>
  <div class="haru-editor">
    <time class="haru-folio" datetime="${date}" aria-label="${dateLabel(date)}">
      <span class="haru-folio-month">${year}년 ${month}월</span>
      <span class="haru-folio-day">${day}</span>
      <span class="haru-folio-weekday">${weekdayLabel(date)}</span>
    </time>
    <form id="haru-form" class="haru-page-content" method="post" action="/save"${submitted !== undefined ? ' data-draft="true"' : ''}>
      <input type="hidden" name="csrf" value="${escapeHtml(session.csrf)}">
      <input type="hidden" name="date" value="${date}">
      <label class="haru-visually-hidden" for="haru-field">일기. 첫 줄에 제목, 다음 줄부터 본문을 쓰세요.</label>
      <textarea class="haru-native" id="haru-field" name="entry" rows="7" placeholder="첫 줄에 제목을 쓰세요">${escapeHtml(draft)}</textarea>
      <div id="haru-entry" class="haru-writing" contenteditable="plaintext-only" role="textbox" aria-multiline="true"
           aria-label="일기. 첫 줄에 제목, 다음 줄부터 본문을 쓰세요."
           data-placeholder="첫 줄에 제목을 쓰세요"${error ? ' aria-invalid="true"' : ''} hidden></div>
      <footer class="haru-save-line">
        <div class="haru-save-meta">
          <p id="haru-save-status" class="haru-detail" role="status" data-state="${state}">${escapeHtml(status)}</p>
          ${entry ? `<a class="haru-history-link" href="${app.origins.archive}/?date=${date}">지난 일기에서 보기</a>` : ''}
        </div>
        <button class="haru-primary haru-save" type="submit">저장하기</button>
      </footer>
    </form>
  </div>
</section>`, { session });
}

export function archivePage(app, session, date, today, dates, entry) {
  const month = date.slice(0, 7);
  const { offset, days, previous, next } = monthDates(month);
  const cells = days.map(day => {
    const dayNumber = Number(day.slice(-2));
    if (day > today) return `<span class="haru-day haru-day-future" aria-disabled="true" aria-label="${dateLabel(day)}">${dayNumber}</span>`;
    const hasEntry = dates.has(day);
    const label = dateLabel(day) + (hasEntry ? ', 일기 있음' : '');
    return `<a class="haru-day${hasEntry ? ' has-entry' : ''}" href="/?date=${day}" aria-label="${label}"${day === date ? ' aria-current="date"' : ''}>${dayNumber}</a>`;
  }).join('\n');
  return frame(app, `<section id="haru-archive">
  <h1 class="haru-visually-hidden">지난 일기 보기</h1>
  <div class="haru-columns">
    <section class="haru-calendar" aria-label="일기 달력">
      <div class="haru-month">
        <h2>${monthLabel(month)}</h2>
        <div class="haru-month-actions">
          <a href="/?date=${previous}-01" class="haru-arrow" aria-label="이전 달">‹</a>
          ${next <= today.slice(0, 7)
            ? `<a href="/?date=${next}-01" class="haru-arrow" aria-label="다음 달">›</a>`
            : '<button class="haru-arrow" type="button" aria-label="다음 달" disabled>›</button>'}
        </div>
      </div>
      <div class="haru-weekdays" aria-hidden="true"><span>일</span><span>월</span><span>화</span><span>수</span><span>목</span><span>금</span><span>토</span></div>
      <div class="haru-days">${'<span></span>'.repeat(offset)}${cells}</div>
    </section>
    <article class="haru-reading">
      <p class="haru-detail">${dateLabel(date)}</p>
      ${entry ? `<h2 id="haru-reading-title">${escapeHtml(entry.title)}</h2>
        <p id="haru-reading-body">${escapeHtml(entry.body)}</p>` :
        `<p id="haru-reading-title" class="haru-empty">이날 작성한 일기가 없습니다.</p>
        ${date === today ? `<a class="haru-history-link" href="${app.origins.write}/">오늘 일기 쓰기</a>` : ''}`}
    </article>
  </div>
</section>`, { session });
}

export function signedOutPage(app, {
  heading = `${app.label}에서 로그아웃했습니다`,
  detail = '다시 로그인하면 내 일기를 볼 수 있어요.',
  discarded = false,
} = {}) {
  return frame(app, `<section id="haru-signed-out">
  <h1>${escapeHtml(heading)}</h1>
  ${detail ? `<p class="haru-detail">${escapeHtml(detail)}</p>` : ''}
  ${discarded ? '<p class="haru-detail" id="haru-discarded">작성 중이던 변경 사항은 저장되지 않았어요.</p>' : ''}
  <a class="haru-primary" href="/login">로그인</a>
</section>`, { title: heading });
}
