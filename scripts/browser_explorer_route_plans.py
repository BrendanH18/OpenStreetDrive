"""Check a manually planned trip in Chromium against a running local app or built static demo."""

import argparse


def check_explorer_route_plans(page, url, demo=False):
    from playwright.sync_api import expect

    page.goto(url.rstrip("/") + "/?map=toronto&explore=1&drive=manual&quality=low", wait_until="domcontentloaded")
    page.wait_for_function("window.__jev?.explorer.dialog.open", timeout=120_000)
    page.evaluate("window.__jev.view.render = () => {}")
    before = page.evaluate("({ tick: __jev.world.tick, title: __jev.drive?.title, route: __jev.world.route?.id })")
    page.get_by_role("button", name="Plan a route", exact=True).click()
    panel = page.get_by_role("region", name="Plan a route")
    origin = panel.get_by_role("combobox", name="From", exact=True)
    destination = panel.get_by_role("combobox", name="To", exact=True)
    expect(destination).to_be_focused()
    expect(origin).to_have_value("The car, on " + page.evaluate("__jev.explorer.routePlan.city.carPlace().name"))
    destination.fill("street-not-in-the-map")
    expect(panel.get_by_text("No corner by that name")).to_be_visible()
    destination.press("Escape")
    expect(panel).to_be_visible()  # (the first Escape only closes the list)
    destination.fill("Bathurst")
    options = panel.get_by_role("option")
    names = options.all_text_contents()
    assert names and all("Bathurst" in name for name in names), names
    # Choose a real intersection through the UI. Compare the selected server geometry with the API answer.
    name = "Bathurst Street & Harbord Street"

    def choose():
        destination.fill("harbord bathurst")
        expect(options.first).to_have_text(name)
        destination.press("Enter")

    if demo:
        choose()
        response = None
    else:
        page.route("**/api/route", lambda req: req.fulfill(status=503, json={"error": "Temporary failure"}), times=1)
        choose()
        expect(panel.get_by_text("Temporary failure", exact=False)).to_be_visible()
        page.route("**/api/route", lambda req: req.fulfill(json={"routes": [], "reason": "No connected lane"}), times=1)
        panel.get_by_role("button", name="Retry route").click()
        expect(panel.locator("p[role=status]")).to_contain_text("No connected lane")
        expect(panel.get_by_role("button", name="Drive this route")).to_have_count(0)
        panel.get_by_role("button", name="Clear to", exact=True).click()
        expect(destination).to_have_value("")
        with page.expect_response(lambda r: r.url.endswith("/api/route")) as route_request:
            choose()
        response = route_request.value
        assert response.request.post_data_json["k"] == 3
    expect(panel.get_by_text("Directions for Route 1", exact=True)).to_be_visible()
    choices = panel.get_by_role("radio")
    expect(panel.locator("p[role=status]")).to_contain_text(f"to {name}.")
    if demo:
        assert choices.count() == 0
        expect(panel.locator("p[role=status]")).to_have_text(f"1 route to {name}.")
        selected = 0
    else:
        routes = response.json()["routes"]
        assert len(routes) >= 2
        expect(choices).to_have_count(len(routes))
        selected = len(routes) - 1
        choices.nth(selected).check()
        expect(panel.locator(".plan-comparison")).to_contain_text("Compared with Route 1")
        expect(panel.locator(".plan-comparison")).to_contain_text("Different section")
    directions = panel.get_by_text(f"Directions for Route {selected + 1}", exact=True)
    expect(directions).to_be_visible()
    directions.click()
    # Nothing on the street has changed for looking.
    assert (
        page.evaluate("({ tick: __jev.world.tick, title: __jev.drive?.title, route: __jev.world.route?.id })") == before
    )
    # How hard it is, and why, before setting off.
    assert panel.locator(".plan-headline .difficulty").inner_text() in ("Easy", "Medium", "Hard")
    assert panel.locator(".plan-reasons li").count() in (1, 2)
    steps = panel.locator(".plan-directions li").all_text_contents()
    # Escape steps back to the neighbourhood, where the trip waits as it was; a second one would leave Explore.
    planned = panel.inner_text()
    panel.get_by_role("button", name="Drive this route").press("Escape")
    expect(panel).to_be_hidden()
    trip = page.locator(".explorer-dialog").get_by_role("button", name="Back to your trip")
    expect(trip).to_be_focused()
    trip.click()
    expect(panel).to_be_visible()
    assert panel.inner_text() == planned and destination.input_value() == name
    # The route in the street's own blue, the others dotted beside it, and a pin where it ends.
    page.wait_for_function("!__jev.explorer.atlas.due && __jev.explorer.atlas.settled")
    palette = page.locator(".atlas-map").evaluate("""c => {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, counts = {};
      for (let i = 0; i < d.length; i += 4) {
        const rgb = [d[i], d[i + 1], d[i + 2]].join(',');
        counts[rgb] = (counts[rgb] || 0) + 1;
      }
      return counts;
    }""")
    assert palette.get("76,194,255", 0) > 300 and palette.get("87,210,127", 0) > 100
    shown = page.evaluate("""() => {
      const { trip, view, width, height, insets } = __jev.explorer.atlas, route = trip.routes[trip.chosen];
      const inside = route.pts.every(([x, y]) => {
        const px = view.ox + x * view.scale, py = view.oy - y * view.scale;
        return px >= insets.left && py >= insets.top && px <= width - insets.right && py <= height - insets.bottom;
      });
      return { chosen: trip.chosen, routes: trip.routes.length, inside };
    }""")
    assert shown == {"chosen": selected, "routes": 1 if demo else len(routes), "inside": True}, shown
    assert steps[0].startswith("Start on ") and "from the chosen corner" in steps[-1]
    summary = panel.locator(".plan-metrics").inner_text()
    headline = panel.locator(".plan-headline strong").inner_text()
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    panel.get_by_role("button", name="Copy directions").click()
    expect(panel.get_by_text("Directions copied.")).to_be_visible()
    copied = page.evaluate("navigator.clipboard.readText()")
    assert name in copied and summary in copied and copied.endswith("\n".join(steps))
    page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: undefined })")
    panel.get_by_role("button", name="Copy directions").click()
    expect(panel.get_by_label("Directions to copy")).to_have_value(copied)
    panel.get_by_role("button", name="Drive this route").click()
    expect(page.locator(".explorer-dialog")).to_be_hidden()
    installed = page.evaluate("""() => {
      const {world, drive} = window.__jev, route = world.route;
      return { edges: route.edges, endpoint: route.endPoint(), destination: world.destination,
               signals: route.controls.filter(c => c.control.type === 'signal').length,
               stops: route.controls.filter(c => c.control.type === 'stop').length,
               metres: route.length, turns: route.turns.length, title: drive.title };
    }""")
    assert installed["endpoint"] == installed["destination"] and installed["title"] == "Drive to " + name
    # One distance for one route: over the sheet, in its details and where the directions end.
    metres = installed["metres"]
    said = f"{int(metres / 10 + 0.5) * 10} m" if metres < 995 else f"{metres / 1000:.1f} km"
    assert headline == said and summary.startswith(said + " · "), (headline, summary, metres)
    assert len(steps) == installed["turns"] + 2 and (metres >= 995 or steps[-1].startswith(said + " · ")), steps[-1]
    for key, noun in [("turns", "turn"), ("signals", "signal"), ("stops", "stop sign")]:
        n = installed[key]
        assert f"{n} {noun}{'' if n == 1 else 's'}" in summary
    if not demo:
        assert installed["edges"] == routes[selected]["edges"]
        assert installed["endpoint"] == routes[selected]["polyline"][-1]
    check_trip_from_a_corner(page, demo)
    print(
        f"{'Static demo' if demo else 'Local app'}: {name}; route {selected + 1}; {summary}; both copy paths, the "
        "drive and a trip from another corner verified."
    )


def check_trip_from_a_corner(page, demo):
    """Plan with the arrow keys on the map and from a corner the car is not at: the street is built again there."""
    from playwright.sync_api import expect

    page.evaluate("__jev.explorer.open()")
    canvas = page.locator(".atlas-map")
    page.wait_for_function("__jev.explorer.atlas.source?.corners?.length > 50")
    canvas.focus()
    for key in ("ArrowRight", "ArrowDown", "ArrowRight"):
        canvas.press(key)
    end = page.evaluate("__jev.explorer.atlas.cursor.name")
    canvas.press("Enter")
    panel = page.get_by_role("region", name="Plan a route")
    expect(panel.get_by_role("combobox", name="To", exact=True)).to_have_value(end)
    origin = panel.get_by_role("combobox", name="From", exact=True)
    origin.fill("harbord bathurst")
    expect(panel.get_by_role("option").first).to_contain_text("Harbord")
    origin.press("Enter")
    go = panel.get_by_role("button", name="Drive this route")
    expect(go).to_be_visible()
    # The last of the routes offered: the router's own first choice would hide a pick that got lost on the way.
    # (the static demo's router has only the one)
    start, finish, edges, offered = page.evaluate("""() => {
      const plan = __jev.explorer.routePlan;
      plan.choose(plan.plans.length - 1);
      const trip = plan.trip();
      return [[trip.from.x, trip.from.y], trip.end, trip.data.edges, plan.plans.length];
    }""")
    assert demo or offered > 1, "only one route was offered"
    with page.expect_navigation(wait_until="domcontentloaded"):
        go.click()
    assert "trip=" in page.url, page.url
    page.wait_for_function("window.__jev?.world.route", timeout=120_000)
    page.evaluate("window.__jev.view.render = () => {}")
    ego, reached, driven = page.evaluate(
        "[[__jev.world.ego.x, __jev.world.ego.y], __jev.world.route.endPoint(), __jev.world.route.edges]",
    )
    assert driven == edges, (driven, edges)
    assert max(abs(a - b) for a, b in zip(ego, start)) < 25, (ego, start)
    assert max(abs(a - b) for a, b in zip(reached, finish)) < 25, (reached, finish)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--demo-url")
    args = parser.parse_args()

    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for url, demo in [(args.url, False), (args.demo_url, True)]:
            if url:
                page = browser.new_page(bypass_csp=True)
                check_explorer_route_plans(page, url, demo)
                page.close()
        browser.close()
