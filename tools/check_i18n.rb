#!/usr/bin/env ruby
# Checks that every text on the site is translated in every language. Exits 1 if something is missing.
#
# Usage: ruby tools/check_i18n.rb
require "json"

# Never translated: names, products, and the HUD/keyboard labels
NAMES = ["Marathon", "Anniversary", "Arrival", "Durandal", "Infinity", "Classic", "Remastered", "Tau Ceti IV",
         "Bungie", "Godot", "Itch.io", "Pfhor", "S'pht", "macOS", "Windows", "iOS", "Android", "Tab", "Rot"].freeze
# Real translations that happen to be spelled the same in these languages
SAME_WORD = { "nav.sections" => %w[fr en], "nav.trilogy" => %w[fr de] }.freeze

NAMES_RE = /(?<!\p{L})(?:#{Regexp.union(NAMES).source})(?!\p{L})/i
VOID = %w[br hr img input meta link].freeze

# True when the text still has words once tags, entities and names are removed
def words?(text)
  text.gsub(/<[^>]+>|&#?\w+;/, " ").tr("’", "'").gsub(NAMES_RE, "").match?(/\p{L}/)
end

def problems(html, dictionary)
  found = []
  langs = html[/const LANGS = \[(.*?)\]/, 1].scan(/\w+/)
  used = html.scan(/data-i18n="([^"]+)"/).flatten + html.scan(/"(meta\.\w+)"/).flatten +
         html.scan(/data-i18n-attr="([^"]+)"/).flatten.flat_map { |list| list.split(";").map { |pair| pair.split(":")[1] } }

  (used + dictionary.values.flat_map(&:keys)).uniq.each do |key|
    values = langs.map { |lang| [lang, dictionary.fetch(lang, {})[key].to_s.strip] }
    empty, filled = values.partition { |_, text| text.empty? }
    found << "#{key}: missing in #{empty.map(&:first).join(", ")}" if empty.any?
    filled.group_by(&:last).each do |text, same|
      same = same.map(&:first)
      next if same.size < 2 || !words?(text) || (same - SAME_WORD.fetch(key, [])).empty?
      found << "#{key}: same text in #{same.join(", ")}: #{text}"
    end
  end

  # Text written straight in the page. Skipped blocks keep their newlines so line numbers stay right.
  body = html.gsub(/\A.*?(?=<body)|<!--.*?-->|<(script|style|svg|select)\b.*?<\/\1>/m) { |skipped| "\n" * skipped.count("\n") }
  line = 1
  open_tags = []
  body.scan(/<[^>]+>|[^<]+/) do |token|
    if token.start_with?("</")
      index = open_tags.rindex { |name, _| name == token[/\w+/] }
      open_tags.slice!(index..-1) if index
    elsif token.start_with?("<")
      name = token[/\w+/]
      token.scan(/\s(aria-label|alt|title|placeholder)="([^"]*)"/) do |attr, text|
        found << "index.html:#{line}: #{attr} without a key: #{text}" if words?(text) && !token.match?(/data-i18n-attr="(?:[^"]*;)?#{attr}:/)
      end
      open_tags << [name, token.include?("data-i18n=")] unless VOID.include?(name)
    elsif words?(token) && open_tags.none?(&:last)
      found << "index.html:#{line + token[/\A\s*/].count("\n")}: text without a key: #{token.strip}"
    end
    line += token.count("\n")
  end
  found
end

# Self-check: one of each problem, next to things that must pass
sample = <<~HTML
  <body><p data-i18n="a">x<br></p><p data-i18n="b">x</p><b>Marathon 2</b>
  <i>Bonjour</i><a aria-label="Salut"></a></body>
  <script>const LANGS = ["fr", "en"];</script>
HTML
expected = ["a: missing in en", "b: same text in fr, en: Oui", "index.html:2: text without a key: Bonjour", "index.html:2: aria-label without a key: Salut"]
actual = problems(sample, "fr" => { "a" => "Un", "b" => "Oui", "c" => "Godot" }, "en" => { "b" => "Oui", "c" => "Godot" })
abort "Self-check failed: #{actual}" unless actual == expected

root = File.expand_path("..", __dir__)
html = File.read("#{root}/index.html", encoding: "utf-8")
dictionary = JSON.parse(File.read("#{root}/i18n.json", encoding: "utf-8"))
found = problems(html, dictionary)
abort "#{found.join("\n")}\n#{found.size} problem(s)" if found.any?
puts "OK: #{dictionary.values.flat_map(&:keys).uniq.size} keys, #{dictionary.keys.join(", ")}"
