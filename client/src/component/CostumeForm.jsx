import { useId } from 'react';
import { COSTUME_REPAIRS, costumeViews, spotObject, wholeCostume } from '../service/aiImage.js';
import { useTranslation } from '../translation/index.jsx';

// A prepared costume: repair all of it (choose the side the picture shows), or one object where the picture is painted green.
// objects: { <object id>: <view id> }, what will be sent; pictureUrl(objectId, viewId) gives the design picture.
export default function CostumeForm({ costumes, costume, repair, objects, disabled, pictureUrl, onCostume, onRepair, onObjects }) {
  const { t } = useTranslation();
  const baseId = useId();
  const chosen = costumes.find((item) => item.id === costume);
  const viewId = Object.values(objects)[0] || '';
  const spot = repair === 'spot';

  function handleView(id) {
    if (!spot) return onObjects(wholeCostume(chosen, id));
    const [objectId] = Object.keys(objects);
    return onObjects({ [objectId]: id });
  }

  function renderRepair(id) {
    return (
      <label key={id} className="image-choice">
        <input type="radio" name={`${baseId}-repair`} checked={repair === id} disabled={disabled} onChange={() => onRepair(id)} />
        <span>
          <strong>{t(`aiImage.costume.${id}.name`)}</strong>
          <span className="count">{t(`aiImage.costume.${id}.hint`)}</span>
        </span>
      </label>
    );
  }

  function renderObject(object) {
    return (
      <label key={object.id} className="image-choice">
        <input type="radio" name={`${baseId}-object`} checked={Boolean(objects[object.id])} disabled={disabled} onChange={() => onObjects(spotObject(object, viewId))} />
        {object.name}
      </label>
    );
  }

  function renderObjects() {
    if (!spot) return null;
    return (
      <fieldset className="image-choices">
        <legend className="image-section-title">{t('aiImage.costume.object')}</legend>
        {chosen.objects.map(renderObject)}
      </fieldset>
    );
  }

  function renderView(view) {
    return (
      <label key={view.id} className="image-choice">
        <input type="radio" name={`${baseId}-view`} checked={viewId === view.id} disabled={disabled} onChange={() => handleView(view.id)} />
        {view.name}
      </label>
    );
  }

  function renderViews() {
    const object = chosen.objects.find((item) => objects[item.id]);
    if (spot && !object) return null;
    const views = spot ? object.views : costumeViews(chosen);
    return (
      <fieldset className="image-choices">
        <legend className="image-section-title">{t('aiImage.costume.view')}</legend>
        {views.map(renderView)}
      </fieldset>
    );
  }

  function renderPicture(object) {
    const view = object.views.find((item) => item.id === objects[object.id]);
    if (!view?.picture) return null;
    return (
      <figure key={object.id} className="image-design">
        <img src={pictureUrl(object.id, view.id)} alt={t('aiImage.costume.design', { name: object.name })} />
        <figcaption>{object.name}</figcaption>
      </figure>
    );
  }

  function renderForm() {
    if (!chosen) return <span className="count">{t('aiImage.costume.none')}</span>;
    return (
      <>
        <div className="image-choices">{COSTUME_REPAIRS.map(renderRepair)}</div>
        {renderObjects()}
        {renderViews()}
        <div className="image-designs">{chosen.objects.map(renderPicture)}</div>
      </>
    );
  }

  return (
    <section className="image-section">
      <label className="image-section-title" htmlFor={baseId}>{t('aiImage.costume.label')}</label>
      <select id={baseId} className="text-input" value={costume} disabled={disabled} onChange={(e) => onCostume(e.target.value)}>
        {costumes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>
      {renderForm()}
    </section>
  );
}
