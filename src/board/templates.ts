import type { Item } from './model.ts'
import type { Editor } from './editor.ts'
import { makeItem, duplicate, uid } from './model.ts'
import { around, center, lineItem, overlap, padding, union } from './geometry.ts'
import { read, store } from './sync.ts'
export const categories = [
  'Фасилитация',
  'Ретроспектива',
  'Планирование',
  'Исследования',
  'Рабочие процессы',
  'Схемы и диаграммы',
]
export type Template = {
  id: string
  name: string
  category: number
  items: Item[]
  author: string
  description: string
  custom?: boolean
}
const tint = ['#fff7a4', '#c4e7ff', '#e1d1fd', '#bfead6', '#ffd5df', '#ffe0b6', '#dfeb9e', '#bde9e5']
const accent = ['#e59830', '#4984d0', '#9671dc', '#3fa986', '#dc6389', '#ed7b40', '#899f41', '#358f8a']
const dark = '#1e2739'
function builder() {
  const items: Item[] = []
  const add = (kind: Item['kind'], x: number, y: number, w: number, h: number, extra: Partial<Item> = {}) => {
    const i = makeItem(kind, 'p1', items.length + 1, { x, y, w, h }, extra)
    items.push(i)
    return i
  }
  const text = (s: string, x: number, y: number, w: number, size = 22, bold = false, ink = dark) =>
    add('text', x, y, w, Math.ceil(size * 1.35) * s.split('\n').length, {
      text: s,
      font: 'Montserrat',
      size,
      bold,
      ink,
    })
  const card = (
    s: string,
    x: number,
    y: number,
    w: number,
    h: number,
    fill: string,
    size = 18,
    bold = false,
    ink = dark,
  ) =>
    add('shape', x, y, w, h, { shape: 'round', fill, stroke: 0, text: s, size, bold, ink, align: 'center' })
  const note = (s: string, x: number, y: number, fill: string, w = 128, h = w, size = 16) =>
    add('note', x, y, w, h, { fill, text: s, size, ink: dark, align: 'center' })
  const arrow = (a: Item, b: Item, curve: Item['curve'] = 'elbow', end: Item['end'] = 'arrow') => {
    const item = add('line', 0, 0, 1, 1, { from: a.id, to: b.id, stroke: 2, color: '#8994a6', end, curve })
    Object.assign(item, lineItem(item, center(a), center(b)))
    return item
  }
  return { add, items, text, note, card, arrow }
}
type Builder = ReturnType<typeof builder>
function template(
  id: string,
  name: string,
  category: number,
  description: string,
  make: (b: Builder) => void,
): Template {
  const b = builder()
  make(b)
  return { id, name, category, description, author: 'Штрих', items: b.items }
}
function columns(b: Builder, headings: string[], texts: string[][], empty = false) {
  headings.forEach((heading, n) => {
    const x = n * 314,
      color = accent[[1, 0, 3, 2][n]]
    b.add('column', x, 0, 296, 530, {
      text: heading,
      color,
      fill: '#f0f2f6',
      size: 20,
      bold: true,
      align: 'left',
      font: 'Montserrat',
    })
    if (!empty)
      texts[n].forEach((text, j) =>
        b.add('card', x + 14, 68 + j * 142, 268, 126, {
          text,
          color,
          fill: '#ffffff',
          size: 18,
          tag: n === 2 ? 'Готово' : ['Задача', 'Обсудить', 'Проверить'][j],
          done: n === 2,
          align: 'left',
        }),
      )
  })
}
function matrix(b: Builder, title: string, heads: string[], axes: string[], rows: string[][], type = 0) {
  b.text(title, 0, 0, 1000, 38, true)
  const w = heads.length >= 5 ? 234 : 284
  heads.forEach((s, k) => b.card(s, 212 + k * w, 84, w - 10, 64, tint[(k + type) % tint.length], 21, true))
  axes.forEach((s, n) => {
    const y = 162 + 135 * n
    b.card(s, 0, y, 196, 124, '#f1f3f6', 18, true)
    heads.forEach((_, k) => {
      const x = 212 + k * w,
        fill = tint[type === 0 ? 0 : (n + 1) % tint.length]
      const text = rows[n]?.[k] || ''
      b.note(text, x + 6, y + 8, fill, w * 0.5 - 13, 108, 15)
      b.note('', x + w * 0.5, y + 8, fill, w * 0.5 - 14, 108)
    })
  })
}
function quadrants(b: Builder, title: string, labels: string[], ideas: string[]) {
  b.text(title, 0, 0, 1100, 36, true)
  for (let n = 0; n < 4; n++) {
    const x = (n % 2) * 530,
      y = Math.floor(n / 2) * 310 + 80
    b.card(labels[n], x, y, 512, 54, tint[[3, 4, 1, 5][n]], 22, true)
    for (let k = 0; k < 3; k++)
      b.note(k ? '' : ideas[n], x + 10 + k * 170, y + 78, tint[[3, 4, 1, 5][n]], 150, 165, 18)
  }
}
function workshop(b: Builder, title: string, labels: string[], questions: string[]) {
  b.text(title, 0, 0, 1000, 38, true)
  labels.forEach((s, n) => {
    const x = n * 354
    b.card(s, x, 84, 334, 62, tint[n + 1], 22, true)
    b.text(questions[n], x + 4, 166, 330, 16)
    for (let j = 0; j < 6; j++)
      b.note('', x + 8 + (j % 2) * 166, 205 + Math.floor(j / 2) * 144, tint[n + 1], 150, 127, 18)
  })
}
export const templates: Template[] = [
  template(
    'journey',
    'Customer Journey Map',
    3,
    'Путь клиента от первого знакомства до повторного обращения',
    (b) =>
      matrix(
        b,
        'Карта пути клиента',
        ['Знакомство', 'Выбор', 'Покупка', 'Использование', 'Возвращение'],
        ['Цель', 'Действия', 'Точки контакта', 'Сложности', 'Возможности'],
        [
          ['Найти решение', 'Сравнить', 'Оформить', 'Освоить', 'Повторить'],
          ['Ищет отзывы', 'Читает условия', 'Вводит данные', 'Пробует', 'Продлевает'],
          ['Поиск', 'Сайт', 'Корзина', 'Поддержка', 'Письмо'],
          ['Много вариантов', 'Мелкий шрифт', 'Длинная форма', 'Нет примера', 'Забыл пароль'],
          ['Обзор', 'Сравнение', 'Автозаполнение', 'Подсказки', 'Быстрый вход'],
        ],
      ),
  ),
  template('stories', 'User Story Map', 2, 'Истории пользователей и план релизов', (b) =>
    matrix(
      b,
      'Карта историй',
      ['Регистрация', 'Поиск', 'Просмотр', 'Покупка'],
      ['Сценарий', 'Первая версия', 'Развитие', 'Идеи'],
      [
        ['Войти', 'Найти', 'Изучить', 'Оплатить'],
        ['Вход по почте', 'Поиск по слову', 'Фотографии', 'Корзина'],
        ['Профиль', 'Фильтры', 'Отзывы', 'Промокоды'],
        ['Команда', 'Рекомендации', 'Сравнение', 'Подписка'],
      ],
      3,
    ),
  ),
  template('c4', 'Модель C4', 5, 'Контекст системы, контейнеры и компоненты', (b) => {
    const cols = [
      ['Пользователь', 'Система', 'Внешний сервис'],
      ['Веб-приложение', 'Сервер API', 'База данных'],
      ['Интерфейс', 'Логика', 'Хранилище'],
    ]
    cols.forEach((list, k) => {
      const x = k * 364
      b.text(['1. Контекст', '2. Контейнеры', '3. Компоненты'][k], x, 0, 350, 24, true)
      const nodes = list.map((s, n) =>
        b.card(s, x + 38, n * 174 + 74, 254, 96, n === 2 ? '#697889' : '#2866ab', 20, true, '#ffffff'),
      )
      b.arrow(nodes[0], nodes[1], 'straight')
      b.arrow(nodes[1], nodes[2], 'straight')
      if (k) b.arrow(b.items.filter((i) => i.kind === 'shape').at(-5)!, nodes[1], 'straight')
    })
  }),
  template('product', 'Стратегия продукта', 2, 'От видения продукта к плану действий', (b) => {
    b.text('Стратегия продукта', 0, 0, 900, 40, true)
    const prompts = [
      'Для кого мы работаем?',
      'Какую потребность закрываем?',
      'Почему выберут нас?',
      'Как измерим успех?',
      'Что проверим в первую очередь?',
    ]
    prompts.forEach((s, n) => {
      const y = n * 125 + 90
      b.text(n + 1 + '. ' + s, 0, y, 800, 21, true)
      b.add('shape', 0, y + 43, 850, 63, { shape: 'rect', fill: '#ffffff', color: '#d2d7e1', stroke: 1 })
    })
  }),
  template('swot', 'SWOT-анализ', 3, 'Сильные и слабые стороны проекта', (b) =>
    quadrants(
      b,
      'SWOT-анализ',
      ['Сильные стороны', 'Слабые стороны', 'Возможности', 'Угрозы'],
      ['В чём мы сильнее?', 'Что мешает расти?', 'Что изменилось на рынке?', 'Какие риски учесть?'],
    ),
  ),
  template('retro', 'Ретроспектива команды', 1, 'Что начать, продолжить и прекратить', (b) =>
    workshop(
      b,
      'Ретроспектива',
      ['Начать', 'Продолжить', 'Прекратить'],
      ['Чего нам не хватало?', 'Что у нас получилось?', 'Что мешало работе?'],
    ),
  ),
  template('kanban', 'Канбан', 4, 'Карточки задач по этапам работы', (b) =>
    columns(
      b,
      ['Нужно сделать', 'В работе', 'Готово'],
      [
        ['Собрать пожелания', 'Составить план', 'Распределить задачи'],
        ['Подготовить черновик', 'Проверить результат'],
        ['Определить цель'],
      ],
    ),
  ),
  template('brain', 'Мозговой штурм', 0, 'Собрать идеи, выбрать лучшие, наметить шаги', (b) =>
    workshop(
      b,
      'Мозговой штурм',
      ['Идеи', 'Обсуждение', 'Решения'],
      ['Что можно попробовать?', 'Что стоит уточнить?', 'С чего начинаем?'],
    ),
  ),
  template('mind', 'Интеллект-карта', 5, 'Ветви и связи вокруг основной мысли', (b) => {
    const root = b.add('mind', -112, -34, 224, 68, {
      fill: dark,
      color: dark,
      ink: '#ffffff',
      text: 'Главная тема',
      size: 22,
      bold: true,
    })
    ;['Контекст', 'Цели', 'Ресурсы', 'Идеи', 'Задачи', 'Результат'].forEach((s, n) => {
      const dir = n < 3 ? -1 : 1,
        cy = ((n % 3) - 1) * 200
      const node = b.add('mind', dir * 293 - 88, cy - 28, 176, 56, {
        fill: tint[n],
        color: accent[n],
        text: s,
        size: 19,
        parent: root.id,
        bold: true,
      })
      for (let j = 0; j < 2; j++)
        b.add('mind', dir * 545 - 84, cy - 62 + j * 75, 168, 50, {
          parent: node.id,
          color: accent[n],
          fill: '#ffffff',
          text: ['Вопрос', 'Пример'][j],
          size: 17,
        })
    })
  }),
  template('priority', 'Матрица приоритетов', 2, 'Разделение задач по важности и срочности', (b) =>
    quadrants(
      b,
      'Матрица приоритетов',
      ['Сделать сейчас', 'Запланировать', 'Делегировать', 'Отложить'],
      ['Срочно и важно', 'Важно, но может подождать', 'Срочно, можно поручить', 'Не срочно и не важно'],
    ),
  ),
  template('lesson', 'План занятия', 0, 'Цель, разбор темы, задания и обратная связь', (b) => {
    b.text('Тема занятия', 0, 0, 880, 42, true)
    b.text('Цель урока', 0, 73, 920, 24)
    ;['Разминка', 'Новая тема', 'Практика', 'Итоги'].forEach((s, k) => {
      const x = (k % 2) * 586,
        y = Math.floor(k / 2) * 355 + 150
      b.add('frame', x, y, 560, 286, { fill: '#ffffff', text: s, ink: '#596273', bold: true, size: 19 })
      b.note(
        ['Вспомним прошлое занятие', 'Разберём пример', 'Решим задачу вместе', 'Какие остались вопросы?'][k],
        x + 20,
        y + 20,
        tint[k],
        150,
        130,
      )
    })
  }),
  template('weekly', 'План на неделю', 2, 'Ежедневные приоритеты и задачи', (b) =>
    matrix(
      b,
      'План на неделю',
      ['Пн', 'Вт', 'Ср', 'Чт', 'Пт'],
      ['Приоритет', 'До обеда', 'После обеда', 'Итоги'],
      [],
      1,
    ),
  ),
  template('flow', 'Блок-схема', 5, 'Процесс с проверкой условия и возвратом', (b) => {
    const nodes = [
      b.card('Начало', 0, 134, 170, 70, tint[3]),
      b.card('Задача', 230, 134, 190, 70, tint[1]),
      b.add('shape', 490, 80, 224, 180, {
        shape: 'diamond',
        text: 'Готово?',
        fill: tint[0],
        stroke: 0,
        size: 18,
      }),
      b.card('Проверка', 760, 0, 184, 78, tint[2]),
      b.card('Исправить', 760, 270, 184, 78, tint[4]),
      b.card('Готово', 1020, 0, 172, 78, tint[3]),
    ]
    for (const [a, d] of [
      [0, 1],
      [1, 2],
      [2, 3],
      [2, 4],
      [3, 5],
    ])
      b.arrow(nodes[a], nodes[d])
    b.text('Да', 615, 25, 90, 16, true)
    b.text('Нет', 618, 288, 85, 16, true)
  }),
  template('meeting', 'Итоги встречи', 4, 'Договорённости, вопросы и исполнители', (b) =>
    workshop(
      b,
      'Встреча',
      ['Обсудили', 'Решили', 'Поручили'],
      ['Какие темы подняли?', 'О чём договорились?', 'Кто и что делает?'],
    ),
  ),
  template('blank', 'Пустой канбан', 4, 'Три колонки для ваших задач', (b) =>
    columns(b, ['Планы', 'В работе', 'Выполнено'], [], true),
  ),
  template('plus', 'Плюсы и изменения', 1, 'Короткая ретроспектива после занятия', (b) =>
    workshop(
      b,
      'Обратная связь',
      ['Понравилось', 'Остались вопросы', 'Изменить'],
      ['Что было полезно?', 'Что обсудим ещё?', 'Чем улучшим следующее занятие?'],
    ),
  ),
]
export function applyTemplate(e: Editor, t: Template) {
  const area = union(t.items)
  let box = around(e.insertPoint, area.w, area.h)
  const sections = e.items.filter((i) => overlap(padding(box, 35), i))
  if (sections.length) {
    const edge = union(e.items)
    box.x = edge.x + edge.w + 90
    box.y = edge.y
  }
  const entries = duplicate(t.items, e.page, box.x - area.x, box.y - area.y, e.nextZ)
  if (e.room.commit(entries)) {
    e.closeModal()
    e.choose('select')
    e.fit(entries)
    e.notice('Шаблон добавлен. Дважды нажмите на элемент, чтобы изменить текст.')
  }
}
export function personal() {
  return read<Template[]>('templates', [])
}
export function saveTemplate(e: Editor, name: string) {
  const items = e.active.length ? e.expand(e.active, true, true) : e.items
  if (!items.length) return e.notice('На странице пока нет объектов')
  const template = {
    id: uid(),
    name: name.trim() || e.name,
    category: 0,
    description: 'Мой шаблон',
    author: e.room.me.name,
    items,
    custom: true,
  }
  const list = [template, ...personal()]
  if (JSON.stringify(list).length > 2600000 || !store('templates', list))
    return e.notice('Мало места в браузере. Сохраните доску в файл .sht.')
  e.closeModal()
  e.notice('Шаблон доступен в разделе «Мои шаблоны»')
}
