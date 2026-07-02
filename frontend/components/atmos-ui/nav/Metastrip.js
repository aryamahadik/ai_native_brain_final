'use client';
import React from 'react';
import Avatar from '../primitives/Avatar';

export default function Metastrip({ code, type, typeDot, impact, owner, className = '', children, ...rest }) {
  const max = impact ? Math.max.apply(null, impact.concat([1])) : 1;
  return (
    <div  {...rest}>
      {code && <span >{code}</span>}
      {type && <span >{typeDot && <span   />}{type}</span>}
      {impact && (
        <span  title="impact">
          {impact.map((v, i) => <i key={i}  />)}
        </span>
      )}
      {owner && (
        <button  data-pname={owner}>
          <Avatar name={owner} size="sm" /> {owner}
        </button>
      )}
      {children}
    </div>
  );
}
