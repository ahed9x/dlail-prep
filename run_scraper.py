"""
SAT Educator Question Bank Downloader Runner
============================================
Uses sytelus/sat-eqb-downloader (college_board_scraper) to fetch all Hard,
non-active SAT questions for Math and English (Reading and Writing) across
all subtopics/domains, with exact section, domain, and skill target metadata,
inline SVG positioning, answer options, and explanations.

Website: https://satsuiteeducatorquestionbank.collegeboard.org/digital/search
"""

import argparse
import json
import logging
from pathlib import Path

from college_board_scraper import Scraper, ScraperAmount

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("SATRunner")

# Subtopics (domains) for Math and Reading & Writing
MATH_DOMAINS = {
    "Algebra",
    "Advanced Math",
    "Problem-Solving and Data Analysis",
    "Geometry and Trigonometry",
}

RW_DOMAINS = {
    "Information and Ideas",
    "Craft and Structure",
    "Expression of Ideas",
    "Standard English Conventions",
}


def run_section(
    test_name: str,
    domains: set[str],
    output_dir: Path,
    amount: int | ScraperAmount = ScraperAmount.ALL,
    restart: bool = False,
    max_requests_per_second: float = 3.0,
):
    """Run scraper for a specific test section with all subtopics, Hard difficulty, and active items excluded."""
    logger.info("=" * 70)
    logger.info("Starting section: %s", test_name)
    logger.info("Domains / Subtopics: %s", sorted(domains))
    logger.info("Difficulty: Hard only")
    logger.info("Exclude active questions: True")
    logger.info("Amount: %s", amount)
    logger.info("Output directory: %s", output_dir)
    logger.info("=" * 70)

    scraper = Scraper(
        assessment="SAT",
        test=test_name,
        options=domains,
        difficulties={"Hard"},
        exclude_active_questions=True,
        output_dir=output_dir,
        max_requests_per_second=max_requests_per_second,
    )

    records = scraper.scrape(
        amount=amount,
        output_dir=output_dir,
        save_output=True,
        download_assets=True,
        continue_on_error=True,
        restart=restart,
    )

    logger.info(
        "Finished section %s: %d questions downloaded (status: %s)",
        test_name,
        len(records),
        scraper.last_run_summary.get("status"),
    )
    return records, scraper.last_run_summary


def generate_consolidated_summary(output_dir: Path):
    """Generate a clean consolidated catalog of all downloaded questions."""
    data_jsonl = output_dir / "sat_eqb" / "data.jsonl"
    if not data_jsonl.exists():
        logger.warning("No data.jsonl found at %s", data_jsonl)
        return

    questions = []
    with open(data_jsonl, "r", encoding="utf-8") as f:
        for i, line in enumerate(f, 1):
            line = line.strip()
            if line:
                try:
                    questions.append(json.loads(line))
                except json.JSONDecodeError:
                    logger.warning("Skipping corrupt line %d in %s", i, data_jsonl)

    # Group by Section and Skill
    by_section: dict[str, dict[str, list]] = {}
    for q in questions:
        meta = q.get("metadata", {})
        section = meta.get("test", "Unknown")
        domain = meta.get("domain", "Unknown")
        skill = meta.get("skill", "Unknown")
        key = f"{domain} -> {skill}"

        by_section.setdefault(section, {}).setdefault(key, []).append(q)

    summary_path = output_dir / "sat_eqb" / "catalog_summary.md"
    with open(summary_path, "w", encoding="utf-8") as f:
        f.write("# SAT Hard Questions Dataset Summary\n\n")
        f.write(f"**Total Questions Downloaded**: {len(questions)}\n\n")
        for section, skills_map in by_section.items():
            total_sec = sum(len(items) for items in skills_map.values())
            f.write(f"## Section: {section} ({total_sec} questions)\n\n")
            for skill_key, items in sorted(skills_map.items()):
                f.write(f"- **{skill_key}**: {len(items)} questions\n")
            f.write("\n")

    logger.info("Consolidated catalog summary written to: %s", summary_path)


def main():
    parser = argparse.ArgumentParser(
        description="Scrape Hard, non-active SAT questions for Math and English using sat-eqb-downloader."
    )
    parser.add_argument(
        "--section",
        choices=["math", "english", "both"],
        default="both",
        help="Section to scrape: 'math', 'english' (Reading & Writing), or 'both' (default).",
    )
    parser.add_argument(
        "--amount",
        default="all",
        help="Number of questions per section to scrape, or 'all' (default).",
    )
    parser.add_argument(
        "--output-dir",
        default="sat_dataset",
        help="Target output directory (default: 'sat_dataset').",
    )
    parser.add_argument(
        "--restart",
        action="store_true",
        help="Restart from scratch, ignoring previous download checkpoints.",
    )
    parser.add_argument(
        "--rate-limit",
        type=float,
        default=3.0,
        help="Max requests per second (default: 3.0).",
    )

    args = parser.parse_args()
    if isinstance(args.amount, str) and args.amount.lower() == "all":
        amount_val = ScraperAmount.ALL
    else:
        try:
            amount_val = int(args.amount)
        except (TypeError, ValueError):
            parser.error("--amount must be 'all' or an integer")
        if amount_val <= 0:
            parser.error("--amount must be a positive integer")
    if args.rate_limit <= 0:
        parser.error("--rate-limit must be positive")
    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    if args.section in ("math", "both"):
        run_section(
            test_name="Math",
            domains=MATH_DOMAINS,
            output_dir=out_dir,
            amount=amount_val,
            restart=args.restart,
            max_requests_per_second=args.rate_limit,
        )

    if args.section in ("english", "both"):
        run_section(
            test_name="Reading and Writing",
            domains=RW_DOMAINS,
            output_dir=out_dir,
            amount=amount_val,
            restart=args.restart,
            max_requests_per_second=args.rate_limit,
        )

    generate_consolidated_summary(out_dir)
    logger.info("All requested scraping tasks completed successfully!")


if __name__ == "__main__":
    main()
