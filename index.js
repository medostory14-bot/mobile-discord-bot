import {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} from "discord.js";
import fs from "fs";
import express from "express";
import dotenv from "dotenv";

dotenv.config();

/* ================== حماية من الكراش ================== */
process.on("unhandledRejection", err => console.error("❌ Unhandled Rejection:", err));
process.on("uncaughtException", err => console.error("❌ Uncaught Exception:", err));

/* ================== الإعدادات ================== */
const CONFIG = {
  STAFF_ROLE_ID: "1457403586005831872",
  FOLLOW_CHANNEL_ID: "1435287030484697128",
  FINAL_UPGRADE_CHANNEL_ID: "1457888039673270515",
  STATS_CHANNEL_ID: "1458097832232882308",
  RESULT_RANK_2: "1434522529506267308",
  RESULT_RANK_3: "1434519158426435678",
  LINE_LINK: "https://cdn.discordapp.com/attachments/1449506416065908816/1454546137439801354/1571650a7c706000-1.gif",
  VIOLATION_GUIDE_ROOMS: ["1434330815990464674", "1434521224272150619", "1434514759436472451", "1434516019661242408"],
  TRAINING_ROOMS: ["1458097832232882308", "1434514841204162650", "1434330815990464674", "1434330427900039343", "1434521224272150619", "1434330587480719484", "1434330953018249377", "1434330690928906280", "1434514759436472451", "1434514060937924729", "1434516019661242408", "1434514183461929021"],
  COURSE_ROOMS: ["1435036258266124390"],
  EVENT_ROOMS: ["1435036088950460528"],
  PROMOTION_ROOMS: ["1457888039673270515"]
};

const TASKS_RANK_2 = { "1434330815990464674": "الإرشاد", "1434330427900039343": "الاستقبال", "1434521224272150619": "المخالفات", "1434330587480719484": "الفعاليات", "1434330953018249377": "الإعلام", "1434330690928906280": "CPR" };
const TASKS_RANK_3 = { "1434514759436472451": "الإرشاد", "1434514060937924729": "الاستقبال", "1434516019661242408": "المخالفات", "1434514183461929021": "الفعاليات", "1434514841204162650": "الإعلام", "1434514293830717530": "CPR" };

/* ================== قاعدة البيانات (Progress Only) ================== */
const DB_FILE = "./progress.json";
let progress = new Map();
let statsMemory = { trainees: [], activities: 0, violations: 0, promoted: 0, people: {}, mainEmbedId: null, topEmbedId: null };

function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
      progress = new Map(Object.entries(raw));
    } catch (e) { console.error("Error loading DB", e); }
  }
}

function saveDB() {
  const obj = Object.fromEntries(progress);
  fs.writeFileSync(DB_FILE, JSON.stringify(obj, null, 2));
}

/* ================== Discord Client ================== */
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

/* ================== Web Server ================== */
const app = express();
app.get("/", (req, res) => res.send("✅ Bot is online with progress persistence"));
app.listen(process.env.PORT || 8080);

/* ================== نظام الإحصائيات (Memory Based) ================== */
async function updateStatsDisplay() {
  try {
    const channel = await client.channels.fetch(CONFIG.STATS_CHANNEL_ID).catch(() => null);
    if (!channel) return;

    const mainEmbed = {
      title: "📊 إحصائيات المتابعة الأسبوعية",
      color: 0x5865f2,
      fields: [
        { name: "👥 متدربين جدد", value: `\`${statsMemory.trainees.length}\``, inline: true },
        { name: "📚 أنشطة", value: `\`${statsMemory.activities}\``, inline: true },
        { name: "🚫 مخالفات وإرشاد", value: `\`${statsMemory.violations || 0}\``, inline: true },
        { name: "⬆️ ترقيات", value: `\`${statsMemory.promoted}\``, inline: true }
      ],
      timestamp: new Date()
    };

    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("ws_reset").setLabel("تصفير الأسبوع").setStyle(ButtonStyle.Danger)
    );

    const sortedPeople = Object.values(statsMemory.people).sort((a, b) => (b.courses + b.events) - (a.courses + a.events));
    const listDescription = sortedPeople.length ? sortedPeople.slice(0, 10).map((p, i) => `**${i + 1}. ${p.name}**\n📚 كورسات: ${p.courses} | 🎯 فعاليات: ${p.events}`).join("\n\n") : "لا يوجد بيانات حالياً";

    const topEmbed = { title: "🏆 قائمة النشاط", color: 0xf1c40f, description: listDescription };

    if (statsMemory.mainEmbedId) {
      const msg = await channel.messages.fetch(statsMemory.mainEmbedId).catch(() => null);
      if (msg) await msg.edit({ embeds: [mainEmbed], components: [buttons] });
      else { const n = await channel.send({ embeds: [mainEmbed], components: [buttons] }); statsMemory.mainEmbedId = n.id; }
    } else { const n = await channel.send({ embeds: [mainEmbed], components: [buttons] }); statsMemory.mainEmbedId = n.id; }

    if (statsMemory.topEmbedId) {
      const msg = await channel.messages.fetch(statsMemory.topEmbedId).catch(() => null);
      if (msg) await msg.edit({ embeds: [topEmbed] });
      else { const n = await channel.send({ embeds: [topEmbed] }); statsMemory.topEmbedId = n.id; }
    } else { const n = await channel.send({ embeds: [topEmbed] }); statsMemory.topEmbedId = n.id; }
  } catch (err) { console.error("Stats UI Error:", err); }
}

/* ================== نظام المهام (JSON Based) ================== */
async function syncTask(traineeId, rank, taskName) {
  const key = `${traineeId}_${rank}`;
  if (!progress.has(key)) progress.set(key, { tasks: [], followMessageId: null, resultSent: false });

  const data = progress.get(key);
  const tasksList = (rank === 2 ? TASKS_RANK_2 : TASKS_RANK_3);
  const totalTasks = Object.values(tasksList);

  if (taskName === "الكل") data.tasks = [...totalTasks];
  else if (taskName && !data.tasks.includes(taskName)) data.tasks.push(taskName);

  let listString = totalTasks.map(t => `${data.tasks.includes(t) ? "✅" : "❌"} ${t}`).join("\n");
  const content = `📋 **متابعة مهام رتبة ${rank}**\n━━━━━━━━━━━━━━\n👤 المتدرب: <@${traineeId}>\n\n📝 المهام:\n${listString}\n━━━━━━━━━━━━━━\n📊 التقدم: ${data.tasks.length} / ${totalTasks.length}\n\n🔗 ${CONFIG.LINE_LINK}`;

  const followChannel = await client.channels.fetch(CONFIG.FOLLOW_CHANNEL_ID);
  if (data.followMessageId) {
    const m = await followChannel.messages.fetch(data.followMessageId).catch(() => null);
    if (m) await m.edit({ content });
    else { const s = await followChannel.send({ content }); data.followMessageId = s.id; }
  } else { const s = await followChannel.send({ content }); data.followMessageId = s.id; }

  if (data.tasks.length === totalTasks.length && !data.resultSent) {
    data.resultSent = true;
    const resultCh = await client.channels.fetch(rank === 2 ? CONFIG.RESULT_RANK_2 : CONFIG.RESULT_RANK_3);
    await resultCh.send({ content: `🎉 **جاهز للترقية**\n👤 المتدرب: <@${traineeId}>\n🏅 الرتبة: ${rank}\n\n🔗 ${CONFIG.LINE_LINK}` });
    const finalCh = await client.channels.fetch(CONFIG.FINAL_UPGRADE_CHANNEL_ID);
    await finalCh.send(`**\n- إسم المتدرب : <@${traineeId}>\n- الرتبة الحالية : ${rank}\n\n- جاهز للترقية : ✅\n**`);
  }
  saveDB();
}

/* ================== الأحداث ================== */
client.once(Events.ClientReady, () => {
  loadDB();
  console.log(`✅ Logged in as ${client.user.tag}`);
  updateStatsDisplay();
});

client.on(Events.MessageReactionAdd, async (reaction, user) => {
  if (user.bot || reaction.emoji.name !== "✅") return;
  try {
    await reaction.fetch();
    const msg = reaction.message;
    const member = await msg.guild.members.fetch(user.id);
    if (!member.roles.cache.has(CONFIG.STAFF_ROLE_ID)) return;

    const rank = TASKS_RANK_2[msg.channel.id] ? 2 : TASKS_RANK_3[msg.channel.id] ? 3 : null;
    if (rank) {
      const task = (rank === 2 ? TASKS_RANK_2 : TASKS_RANK_3)[msg.channel.id];
      await syncTask(msg.author.id, rank, task);
    }

    if (CONFIG.VIOLATION_GUIDE_ROOMS.includes(msg.channelId)) {
      statsMemory.violations++;
      updateStatsDisplay();
    }
  } catch (err) { console.error(err); }
});

client.on(Events.MessageCreate, async message => {
  if (CONFIG.PROMOTION_ROOMS.includes(message.channel.id)) {
    statsMemory.promoted++;
    updateStatsDisplay();
  }

  if (message.author.bot) return;

  if (message.content.startsWith("مكمل")) {
    const args = message.content.split(/\s+/);
    const trainee = message.mentions.members.first();
    const rank = parseInt(args[args.length - 1]);
    if (trainee && [2, 3].includes(rank)) {
       let taskPart = message.content.replace(/مكمل|<@!?\d+>|\d+/g, "").trim();
       const currentTasks = (rank === 2 ? TASKS_RANK_2 : TASKS_RANK_3);
       if (taskPart === "الكل" || Object.values(currentTasks).includes(taskPart)) {
         await syncTask(trainee.id, rank, taskPart);
         message.reply("✅ تم التحديث بنجاح وحفظ البيانات.");
       }
    }
  }

  // إحصائيات النشاط
  if (CONFIG.TRAINING_ROOMS.includes(message.channel.id) && message.attachments.size > 0) {
    if (!statsMemory.trainees.includes(message.author.id)) statsMemory.trainees.push(message.author.id);
  }
  if (CONFIG.COURSE_ROOMS.includes(message.channel.id) && message.attachments.size > 0) {
    statsMemory.activities++;
    const id = message.author.id;
    if (!statsMemory.people[id]) statsMemory.people[id] = { name: message.member.displayName, courses: 0, events: 0 };
    statsMemory.people[id].courses++;
  }
  if (CONFIG.EVENT_ROOMS.includes(message.channel.id)) {
    statsMemory.activities++;
    const id = message.author.id;
    if (!statsMemory.people[id]) statsMemory.people[id] = { name: message.member.displayName, courses: 0, events: 0 };
    statsMemory.people[id].events++;
  }
  updateStatsDisplay();
});

client.on(Events.InteractionCreate, async interaction => {
  if (interaction.isButton() && interaction.customId === "ws_reset") {
    if (!interaction.member.roles.cache.has(CONFIG.STAFF_ROLE_ID)) return interaction.reply({ content: "❌ لا تملك صلاحية", ephemeral: true });
    statsMemory = { ...statsMemory, trainees: [], activities: 0, violations: 0, promoted: 0, people: {} };
    await updateStatsDisplay();
    interaction.reply({ content: "✅ تم تصفير إحصائيات الأسبوع", ephemeral: true });
  }
});

client.login(process.env.TOKEN);
