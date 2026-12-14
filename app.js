/**
 * Wildlife Explorer
 * Uses the iNaturalist API (https://api.inaturalist.org/v1)
 *
 * Flow:
 *  1. User types a species / place -> autocomplete endpoints give suggestions.
 *  2. User picks a suggestion -> we keep its id (taxon_id / place_id).
 *  3. Search -> /observations and /observations/species_counts are fetched
 *     in parallel and rendered as cards.
 */

const API = "https://api.inaturalist.org/v1";
const PER_PAGE = 12;

// ---- Page elements ----
const form = document.getElementById("search-form");
const speciesInput = document.getElementById("species-input");
const placeInput = document.getElementById("place-input");
const speciesList = document.getElementById("species-suggestions");
const placeList = document.getElementById("place-suggestions");
const statusEl = document.getElementById("status");
const sightingsEl = document.getElementById("sightings");
const countsEl = document.getElementById("species-counts");
const loadMoreBtn = document.getElementById("load-more");
const searchBtn = form.querySelector("button[type='submit']");
const groupSelect = document.getElementById("group-select");
const loadMoreSpeciesBtn = document.getElementById("load-more-species");

// ---- App state: the ids the user has chosen ----
const state = { taxonId: null, placeId: null, iconic: "", page: 1, countsPage: 1, searchId: 0 };

// Counters used to ignore slow, out-of-date autocomplete responses.
let speciesRequestId = 0;
let placeRequestId = 0;

/** Fetch JSON from the API; throws an Error if the request fails. */
async function getJSON(path, params) {
  const url = `${API}${path}?${new URLSearchParams(params)}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed (${response.status})`);
  }
  return response.json();
}

/** Species suggestions for the text the user typed. */
async function fetchSpeciesSuggestions(text) {
  const data = await getJSON("/taxa/autocomplete", { q: text, per_page: 8 });
  return data.results;
}

/** Place suggestions for the text the user typed. */
async function fetchPlaceSuggestions(text) {
  const data = await getJSON("/places/autocomplete", { q: text, per_page: 8 });
  return data.results;
}

/** Individual sightings, filtered by the chosen species and/or place. */
async function fetchObservations(page) {
  const params = { per_page: PER_PAGE, page, photos: true, order_by: "observed_on", order: "desc" };
  if (state.taxonId) params.taxon_id = state.taxonId;
  if (state.placeId) params.place_id = state.placeId;
  if (state.iconic) params.iconic_taxa = state.iconic;
  return getJSON("/observations", params);
}

/** Number of sightings per species, filtered the same way. */
async function fetchSpeciesCounts(page) {
  const params = { per_page: PER_PAGE, page };
  if (state.taxonId) params.taxon_id = state.taxonId;
  if (state.placeId) params.place_id = state.placeId;
  if (state.iconic) params.iconic_taxa = state.iconic;
  return getJSON("/observations/species_counts", params);
}

/** Create an element with optional class and text. */
function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** Create an image; falls back to an empty box if no url. */
function makeImage(url, alt) {
  const img = make("img");
  if (url) img.src = url;
  img.alt = alt;
  img.loading = "lazy";
  return img;
}

/** Show a message above the results. */
function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.className = isError ? "status error" : "status";
}

/** Build one sighting card from an observation object. */
function buildSightingCard(obs) {
  const card = make("article", "card");

  // observation.photos is an array; use the first one if it exists.
  const photo = obs.photos && obs.photos[0];
  const photoUrl = photo ? photo.url.replace("square", "medium") : null;
  card.appendChild(makeImage(photoUrl, "Sighting photo"));

  const info = make("div");

  // taxon can be null when nobody has identified the sighting yet.
  const name = obs.taxon
    ? obs.taxon.preferred_common_name || obs.taxon.name
    : "Unidentified";
  info.appendChild(make("h3", "", name));

  info.appendChild(make("p", "", `Date: ${obs.observed_on || "unknown"}`));
  info.appendChild(make("p", "", `Location: ${obs.place_guess || "unknown"}`));
  info.appendChild(make("p", "", `Observer: ${obs.user ? obs.user.login : "unknown"}`));

  if (photo && photo.attribution) {
    info.appendChild(make("p", "credit", `Photo: ${photo.attribution}`));
  }

  const link = make("a", "", "View on iNaturalist");
  link.href = obs.uri;
  link.target = "_blank";
  link.rel = "noopener";
  info.appendChild(link);

  card.appendChild(info);
  return card;
}

/** Build one species card from a species_counts entry ({count, taxon}). */
function buildSpeciesCard(entry) {
  const taxon = entry.taxon;
  const card = make("article", "card");

  const photo = taxon.default_photo;
  card.appendChild(makeImage(photo ? photo.medium_url : null, taxon.name));

  const info = make("div");
  info.appendChild(make("h3", "", taxon.preferred_common_name || taxon.name));
  info.appendChild(make("p", "sci", taxon.name));
  info.appendChild(make("p", "", `Count: ${entry.count} observations`));
  info.appendChild(make("p", "", `Group: ${taxon.iconic_taxon_name || "unknown"}`));

  // conservation_status only exists for some species; skip the badge otherwise.
  if (taxon.conservation_status) {
    info.appendChild(make("span", "badge", `Status: ${taxon.conservation_status.status_name}`));
  }

  if (photo && photo.attribution) {
    info.appendChild(make("p", "credit", `Photo: ${photo.attribution}`));
  }

  // Clicking the button searches for sightings of just this species.
  info.appendChild(make("br"));
  const pickBtn = make("button", "link-btn", "See sightings of this species");
  pickBtn.type = "button";
  pickBtn.addEventListener("click", () => {
    state.taxonId = taxon.id;
    speciesInput.value = taxon.preferred_common_name || taxon.name;
    window.scrollTo({ top: 0, behavior: "smooth" });
    runSearch();
  });
  info.appendChild(pickBtn);

  card.appendChild(info);
  return card;
}

/** Append sighting cards to the page. */
function renderSightings(observations) {
  observations.forEach(obs => sightingsEl.appendChild(buildSightingCard(obs)));
}

/** Append species cards to the list. */
function renderSpeciesCounts(entries) {
  entries.forEach(entry => countsEl.appendChild(buildSpeciesCard(entry)));
}

/** Fill a dropdown with suggestion items; onPick is called with the chosen item. */
function showSuggestions(listEl, items, labelFn, photoFn, onPick) {
  listEl.replaceChildren();
  items.forEach(item => {
    const li = make("li");
    const photoUrl = photoFn(item);
    if (photoUrl) li.appendChild(makeImage(photoUrl, ""));
    li.appendChild(make("span", "", labelFn(item)));
    li.addEventListener("click", () => {
      onPick(item);
      listEl.hidden = true;
    });
    listEl.appendChild(li);
  });
  listEl.hidden = items.length === 0;
}

/** Wait until the user stops typing before calling fn (saves API calls). */
function debounce(fn, delay = 400) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

/** Handle typing in the species box. */
const onSpeciesTyping = debounce(async () => {
  state.taxonId = null; // typing again clears the previous choice
  const text = speciesInput.value.trim();
  if (text.length < 2) { speciesList.hidden = true; return; }
  const requestId = ++speciesRequestId;
  try {
    const results = await fetchSpeciesSuggestions(text);
    if (requestId !== speciesRequestId) return; // a newer search replaced this one
    showSuggestions(
      speciesList,
      results,
      t => (t.preferred_common_name ? `${t.preferred_common_name} (${t.name})` : t.name),
      t => (t.default_photo ? t.default_photo.square_url : null),
      t => {
        state.taxonId = t.id;
        speciesInput.value = t.preferred_common_name || t.name;
      }
    );
  } catch (error) {
    setStatus(`Could not load species suggestions: ${error.message}`, true);
  }
});

/** Handle typing in the place box. */
const onPlaceTyping = debounce(async () => {
  state.placeId = null;
  const text = placeInput.value.trim();
  if (text.length < 2) { placeList.hidden = true; return; }
  const requestId = ++placeRequestId;
  try {
    const results = await fetchPlaceSuggestions(text);
    if (requestId !== placeRequestId) return;
    showSuggestions(
      placeList,
      results,
      p => p.display_name,
      () => null,
      p => {
        state.placeId = p.id;
        placeInput.value = p.display_name;
      }
    );
  } catch (error) {
    setStatus(`Could not load place suggestions: ${error.message}`, true);
  }
});

/** Run a search: fetch sightings and species counts together. */
async function runSearch() {
  state.iconic = groupSelect.value;
  if (!state.taxonId && !state.placeId && !state.iconic) {
    setStatus("Choose a species or place from the suggestions, or pick a group.", true);
    return;
  }

  setStatus("Loading...");
  sightingsEl.replaceChildren();
  countsEl.replaceChildren();
  loadMoreBtn.hidden = true;
  loadMoreSpeciesBtn.hidden = true;
  state.page = 1;
  state.countsPage = 1;
  const thisSearch = ++state.searchId;
  searchBtn.disabled = true; // stop double submits while loading

  try {
    const [observations, counts] = await Promise.all([
      fetchObservations(state.page),
      fetchSpeciesCounts(state.countsPage)
    ]);
    if (thisSearch !== state.searchId) return; // a newer search took over

    if (observations.results.length === 0) {
      setStatus("No sightings with photos found for that search.");
      return;
    }

    renderSightings(observations.results);
    if (counts.results.length === 0) {
      countsEl.appendChild(make("p", "status", "No species counts available."));
    } else {
      renderSpeciesCounts(counts.results);
      loadMoreSpeciesBtn.hidden = counts.results.length < PER_PAGE;
    }
    setStatus(`${observations.total_results} sightings with photos found.`);
    loadMoreBtn.hidden = observations.results.length < PER_PAGE;
  } catch (error) {
    setStatus(`Something went wrong: ${error.message}`, true);
  } finally {
    searchBtn.disabled = false;
  }
}

/** Load the next page of sightings. */
async function loadMore() {
  state.page += 1;
  try {
    const observations = await fetchObservations(state.page);
    renderSightings(observations.results);
    loadMoreBtn.hidden = observations.results.length < PER_PAGE;
  } catch (error) {
    setStatus(`Could not load more: ${error.message}`, true);
  }
}

/** Load the next page of species counts. */
async function loadMoreSpecies() {
  state.countsPage += 1;
  try {
    const counts = await fetchSpeciesCounts(state.countsPage);
    renderSpeciesCounts(counts.results);
    loadMoreSpeciesBtn.hidden = counts.results.length < PER_PAGE;
  } catch (error) {
    setStatus(`Could not load more species: ${error.message}`, true);
  }
}

speciesInput.addEventListener("input", onSpeciesTyping);
placeInput.addEventListener("input", onPlaceTyping);
loadMoreBtn.addEventListener("click", loadMore);
loadMoreSpeciesBtn.addEventListener("click", loadMoreSpecies);

// Close the suggestion dropdowns when clicking anywhere else on the page.
document.addEventListener("click", event => {
  if (!event.target.closest(".field")) {
    speciesList.hidden = true;
    placeList.hidden = true;
  }
});
form.addEventListener("submit", event => {
  event.preventDefault();
  runSearch();
});
