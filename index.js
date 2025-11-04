import { Telegraf, Markup } from "telegraf";
import { createClient } from "@supabase/supabase-js";
import "dotenv/config";
import http from "http";

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_KEY
);
const bot = new Telegraf(process.env.BOT_TOKEN);
const sessions = {};

// Главное меню
bot.start((ctx) => {
    ctx.reply(
        `Привет, ${ctx.from.first_name}! 🏒\nЯ бот для записи статистики игр.\n\nВыбери действие:`,
        Markup.inlineKeyboard([
            [Markup.button.callback("➕ Добавить игру", "add")],
            [Markup.button.callback("📊 Показать статистику", "stats")],
        ])
    );
});

// /add → начало сессии
bot.action("add", async (ctx) => {
    const userId = ctx.from.id;
    sessions[userId] = { step: 1 };

    await ctx.answerCbQuery();
    await ctx.editMessageText(
        "Выбрана комната: Ветераны НХЛ.\n\n🏒 Сколько шайб ты забил?"
    );
});

// обработка текстовых сообщений (ввод шайб и пасов)
bot.on("text", async (ctx) => {
    const userId = ctx.from.id;
    const text = ctx.message.text.trim();
    const session = sessions[userId];
    if (!session) return;

    // шаг 1 — ввод шайб
    if (session.step === 1) {
        const goals = parseInt(text);
        if (isNaN(goals)) return ctx.reply("Введите число шайб (например: 3)");

        session.goals = goals;
        session.step = 2;
        return ctx.reply("🎯 Сколько сделал пасов?");
    }

    // шаг 2 — ввод пасов
    if (session.step === 2) {
        const assists = parseInt(text);
        if (isNaN(assists))
            return ctx.reply("Введите число пасов (например: 2)");

        session.assists = assists;
        session.step = 3;

        // показываем выбор даты (последние 7 дней)
        const today = new Date();
        const buttons = [];
        for (let i = 0; i < 7; i++) {
            const d = new Date(today);
            d.setDate(today.getDate() - i);
            const isoDate = d.toISOString().split("T")[0];
            const formatted = d.toLocaleDateString("ru-RU", {
                day: "2-digit",
                month: "2-digit",
            });
            buttons.push([Markup.button.callback(formatted, `day_${isoDate}`)]);
        }

        return ctx.reply("📅 Когда была игра?", Markup.inlineKeyboard(buttons));
    }
});

// обработка inline-кнопок
bot.on("callback_query", async (ctx) => {
    const userId = ctx.from.id;
    const session = sessions[userId];
    const data = ctx.callbackQuery.data;

    if (data === "stats") {
        await ctx.answerCbQuery();
        return showStats(ctx);
    }

    if (data === "back") {
        await ctx.answerCbQuery();
        return ctx.editMessageText(
            "Главное меню:",
            Markup.inlineKeyboard([
                [Markup.button.callback("➕ Добавить игру", "add")],
                [Markup.button.callback("📊 Показать статистику", "stats")],
            ])
        );
    }

    if (!session) {
        await ctx.answerCbQuery();
        return ctx.reply("Сначала начни добавление через /start");
    }

    // шаг 3 — выбор даты
    if (data.startsWith("day_")) {
        session.game_day = data.replace("day_", "");
        session.step = 4;

        await ctx.answerCbQuery();
        await ctx.editMessageText(
            `📅 Дата игры: ${session.game_day}\n🏒 Шайбы: ${session.goals}\n🎯 Пасы: ${session.assists}\n\nВсе верно?`,
            Markup.inlineKeyboard([
                [
                    Markup.button.callback("✅ Да, записать", "confirm"),
                    Markup.button.callback("🔁 Нет, заново", "restart"),
                ],
            ])
        );
    }

    // подтверждение
    if (data === "confirm") {
        await ctx.answerCbQuery();

        const { error } = await supabase.from("stats").insert([
            {
                tg_id: userId.toString(),
                name: ctx.from.first_name,
                username: ctx.from.username || null,
                goals: session.goals,
                assists: session.assists,
                game_day: session.game_day,
            },
        ]);

        if (error) {
            console.error(error);
            await ctx.editMessageText("❌ Ошибка при сохранении 😔");
        } else {
            await ctx.editMessageText(
                `✅ Данные записаны!\n📅 ${session.game_day}\n🏒 Шайбы: ${session.goals}\n🎯 Пасы: ${session.assists}`,
                Markup.inlineKeyboard([
                    [Markup.button.callback("➕ Добавить ещё", "add")],
                    [
                        Markup.button.callback(
                            "📊 Посмотреть статистику",
                            "stats"
                        ),
                    ],
                ])
            );
        }

        delete sessions[userId];
    }

    // перезапуск
    if (data === "restart") {
        await ctx.answerCbQuery();
        delete sessions[userId];
        await ctx.editMessageText("🔁 Хорошо, начнем заново! Напиши /add");
    }
});

// показать статистику
async function showStats(ctx) {
    try {
        const { data, error } = await supabase.from("stats").select("*");
        if (error) throw error;

        if (!data || data.length === 0)
            return ctx.editMessageText("📊 Статистика пока пуста.");

        const grouped = {};
        data.forEach((item) => {
            const tgId = item.tg_id;
            if (!grouped[tgId]) {
                grouped[tgId] = {
                    name: item.name,
                    username: item.username || "—",
                    goals: 0,
                    assists: 0,
                    games: 0,
                };
            }
            grouped[tgId].goals += Number(item.goals) || 0;
            grouped[tgId].assists += Number(item.assists) || 0;
            grouped[tgId].games += 1;
        });

        const sorted = Object.values(grouped).sort((a, b) => b.goals - a.goals);
        let msg = "🏒 Топ игроков:\n\n";
        sorted.forEach((p, i) => {
            msg += `${i + 1}. ${p.name} (@${p.username}) — 🏒 ${p.goals}, 🎯 ${
                p.assists
            }, 🕹 ${p.games}\n`;
        });

        await ctx.editMessageText(msg, {
            reply_markup: {
                inline_keyboard: [[Markup.button.callback("⬅️ Назад", "back")]],
            },
        });
    } catch (err) {
        console.error(err);
        ctx.editMessageText("Ошибка при загрузке статистики 😔");
    }
}

bot.launch();
console.log("✅ Бот запущен и готов!");

// Фейковый сервер для Render
http.createServer((req, res) => res.end("Bot is running")).listen(
    process.env.PORT || 3000,
    () => console.log("Слушаем порт", process.env.PORT || 3000)
);
