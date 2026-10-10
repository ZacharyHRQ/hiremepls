import { describe, expect, test } from "bun:test";
import { isBoardEvent, isTechEvent } from "./events.ts";
import type { Job } from "./types.ts";

function job(title: string): Job {
  return { id: "1", title, url: "", location: "", department: "", company: "" };
}

describe("isBoardEvent", () => {
  test.each([
    "General Trading & Technology Insight Programme - 2027",
    "Women in Trading & Technology Insight Programme - 2027",
    "2027 Point72 Academy Spring Insight Programme – UK",
    "Digital Competition - SPARK 2026",
    "Prosperity 2026 - Role Interest Form",
    "Aarhus Networking event | IMC Trading",
    "Point72 Academy Coffee Chats — Class of 2029 (US)",
    "Career Day 2026 Trafigura Uruguay",
    "2027 EU Chess Academy - Expression of Interest",
    "Women in Trading and Technology Program - 2026",
    "SIG Discovery Day 2027",
    "Jane Street INSIGHT 2027",
    "Citadel Datathon - Fall 2026",
    "Open House: Software Engineering",
    "Spring Week 2027",
  ])("accepts %p", (title) => {
    expect(isBoardEvent(job(title))).toBe(true);
  });

  test.each([
    "Technical Program Manager",
    "Program Manager",
    "Swag Program Manager",
    "Software Engineer – 2027 Graduate Program (August Start)",
    "2027 Summer Technology Internship Programme",
    "Trading Systems Engineer (Event Driven Trading)",
    "Macro Analyst - Event Driven",
    "Teaching Assistant, Academy of Math and Programming (AMP)",
    "AI Instructor, Point72 Academy",
    "Office Assistant – 2 dagen per Week",
    "Rotational Associates Program",
    "Senior Counsel, Competition & Litigation",
    "Senior Specialist, Fleet Partner Insight and Operations",
    "Specialist, GIP Business Insight Analysis",
    "Insight Engineer",
  ])("rejects %p", (title) => {
    expect(isBoardEvent(job(title))).toBe(false);
  });
});

describe("isTechEvent", () => {
  test.each([
    "Projet: Hack & Hire",
    "Singapore | Claude Code Build Day - Opus 5.5",
    "OpenBuilder x Ortcloud Hands On Workshop: Deploy Your AI Agent to Production",
    "Build Your Own AI Hedge Fund: From Research to Execution in One Loop",
    "Solana Workshop: Intro",
    "Singapore AI & Robotics Demo Night (Oct 2026)",
    "The One About AI x SWE",
    "Mindstone Singapore October AI Meetup",
    "SINCON 2026 Conference",
    "Techies x SGInnovate Tech Talk: New Dev Roles in the AI era",
    "Daytona HackSprint Singapore - SWITCH Edition",
    "Kopi JS #71",
    "ROSCon Singapore 2026",
    "DevFest Singapore 2026: Prototyping from Scratch",
    "DevOps Journey - Fast Feedback",
    "Ship It | Replit x TPF Singapore Edition",
    "Quandora Masterclass: Build Your Own AI Hedge Fund in 30 minutes",
    "Common Ground Makeathon: Design x Tech x Culture",
  ])("accepts %p", (title) => {
    expect(isTechEvent(job(title))).toBe(true);
  });

  test.each([
    "Why Your Content Isn't Showing Up in ChatGPT (And How to Fix It)",
    "The 2027 marketing team: smaller, faster, or obsolete?",
    "AI for Business Leaders – AIM ASEAN Certification",
    "From Pipeline to Close: Building Your AI Sales Engine | Google Cloud x JDI x Ingram",
    "The Best Event: Grand Prix Trackside Penthouse Viewing",
    "Beats, Baos & After-Hours: Singapore’s First Dim Sum Rave",
    "Boston Consulting Group x ClaudeSG :AI For SMEs and Local Enterprises",
    "The Book Swap. Women-only.",
    "Future of Finance, Padel Meetup SG [15 OCT 2026]",
    "Ads & AI Singapore Meetup # 13: The AI era Tech scape",
    "Waitlist: Get Better Results from AI Agents in One Day (For Non-Technical Professionals)",
    "Red Alpha & Daylight: Agentic MDR Lunch at GovWare",
    "Beyond Chat: Claude for Finance and Investment (WA-201A)",
    "Business Development for Developer Tools",
  ])("rejects %p", (title) => {
    expect(isTechEvent(job(title))).toBe(false);
  });
});
