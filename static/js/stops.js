/* Location is evaluated only on demand, on this device. Only the stop ID enters the form. */
(() => {
  const button = document.querySelector("#nearest");
  const output = document.querySelector("#nearby-status");
  const stops = JSON.parse(document.querySelector("#stops").textContent);
  const select = document.querySelector("#id_pickup_node");
  if (!button || !select || !stops.length || !navigator.geolocation) return;
  button.hidden = false;
  const rad = angle => angle * Math.PI / 180;
  function distance(a,b,lat,lon) {
    const h = Math.sin(rad(lat-a)/2)**2 + Math.cos(rad(a))*Math.cos(rad(lat))*Math.sin(rad(lon-b)/2)**2;
    return 12742000 * Math.asin(Math.sqrt(Math.min(1,h)));
  }
  button.addEventListener("click", () => {
    button.disabled = true;
    output.textContent = "Finding nearby stops…";
    navigator.geolocation.getCurrentPosition(({coords}) => {
      const nearby = stops.map(stop => ({...stop, metres:distance(coords.latitude,coords.longitude,stop.latitude,stop.longitude)}))
        .sort((a,b) => a.metres-b.metres)[0];
      button.disabled = false;
      output.textContent = "Nearest stop is " + nearby.name + ", about " + Math.round(nearby.metres) + " m away in a straight line.";
      if (nearby.metres <= 1500) select.value = String(nearby.id);
      else output.textContent += " Choose a pickup manually.";
    }, () => {
      output.textContent = "Couldn’t use location. Choose a pickup from the list.";
      button.disabled = false;
    }, {maximumAge:60000, timeout:8000});
  });
})();
